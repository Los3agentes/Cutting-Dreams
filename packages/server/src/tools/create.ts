import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CUTOUT_MODELS,
  type CutoutModel,
  type CutoutRegion,
  cutout,
  excerptPicture,
  excerptSound,
  KOKORO,
  type MediaRecord,
  mediaInfo,
  notReady,
  type Probe,
  renderMatte,
  SOUND_MODELS,
  speak,
  splitStems,
  stabilize,
  UPSCALE_MODEL,
  upscale,
  voiceWords,
} from '@cuttingfloor/engine';
import type { JobLane } from '@cuttingfloor/jobs';
import {
  CfError,
  CreateCutoutInput,
  CreateLipsyncInput,
  CreateMatteInput,
  CreateMotionInput,
  CreateStabilizedInput,
  CreateStemsInput,
  CreateStemsResult,
  CreateStillInput,
  CreateUpscaledInput,
  CreateVoiceoverInput,
  LIPSYNC_LIMITS,
  MediaInfo,
  MOTION_LIMITS,
  MotionRequest,
  SOUNDS_LIMITS,
  type Stem,
  UPSCALE_LIMITS,
  withJob,
} from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import type * as z from 'zod/v4';
import { admitJob } from '../meter.ts';
import { renderInSandbox } from '../motion.ts';
import { pairedSpan } from '../render.ts';
import { guard, jobReply, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';
import { SYNC_URL, syncKeyRequired, syncLipsync } from '../sync.ts';

// create.*: new media from a recipe. Each is a job whose result is a media_id; the same recipe
// returns the same media while it lives. HTML runs only in the motion sandbox.

/** create.cutout's region as the model takes it: a frame, and a box and/or points. */
function cutoutRegion(
  region: z.infer<typeof CreateCutoutInput>['region'],
  p: Probe,
): CutoutRegion | undefined {
  if (!region) return undefined;
  const hasBox = [region.x, region.y, region.w, region.h].filter((v) => v !== undefined).length;
  if (hasBox && hasBox < 4) {
    throw new CfError('bad_request', 'region: a box needs all of x, y, w and h', {
      hint: 'Give the top-left x, y and the size w, h as fractions of the picture, or leave the box out and give points',
    });
  }
  if (!hasBox && !region.points?.length) {
    throw new CfError('bad_request', 'region needs a box (x, y, w, h) or points', {
      hint: "Give the item's bounds, e.g. a box from judge.ask or media.analyze look, or a point on it",
    });
  }
  const duration = p.duration ?? 0;
  if (p.kind !== 'image' && duration && region.at_seconds >= duration) {
    throw new CfError('bad_request', `region.at_seconds ${region.at_seconds} is past the end`, {
      hint: `The media is ${duration.toFixed(2)} s long; give a time where the item is on screen`,
    });
  }
  const fps = p.video?.fps;
  const frame = fps && p.kind !== 'image' ? Math.floor((region.at_seconds * fps.num) / fps.den) : 0;
  const round = (v: number) => Math.round(v * 10_000) / 10_000;
  return {
    frame,
    ...(hasBox
      ? {
          box: {
            x: round(region.x as number),
            y: round(region.y as number),
            w: round(Math.min(region.w as number, 1 - (region.x as number))),
            h: round(Math.min(region.h as number, 1 - (region.y as number))),
          },
        }
      : {}),
    ...(region.points?.length
      ? { points: region.points.map((q) => ({ x: round(q.x), y: round(q.y), keep: q.keep })) }
      : {}),
  };
}

/** Bumped when the output of a recipe would change, so old cached results aren't reused. */
const RECIPE_VERSION = 'frames-2';

const annotations = (title: string) => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

/**
 * The flow every tool that makes media shares: idempotency, the recipe cache (the same recipe
 * gives the media made before), then a job that makes the file and imports it.
 */
export function mediaCreator(deps: ServerDeps) {
  const rt = deps.runtime;
  /** Shared flow: idempotency, the recipe cache, then a job that makes the file and imports it. */
  return async function create(
    ctx: unknown,
    tool: string,
    args: { name?: string | undefined; idempotency_key?: string | undefined },
    recipe: unknown,
    /** The file, or the file and what went wrong making it (a page's problems). */
    make: (
      dir: string,
      progress: (f: number, m: string) => void,
      signal: AbortSignal,
    ) => Promise<string | { file: string; warnings: string[] }>,
    /** After import: anything else kept with the media (e.g. a voiceover's word timings). */
    finish?: (
      record: MediaRecord,
      progress: (f: number, m: string) => void,
      signal: AbortSignal,
    ) => Promise<MediaRecord>,
    /**
     * The resource its work holds. sandbox: the sandbox's, which queues it there. heavy: a long
     * model run. remote: waiting on a provider.
     */
    lane: JobLane = 'engine',
    /** The media it is made from, for its origin. */
    from: string[] = [],
    /** Seconds of media it reads, when known (short work, and its stall limit). */
    work?: number,
    /** The result for a made media, when it is more than the media's info (score.render). */
    shape: (record: MediaRecord) => unknown | Promise<unknown> = (record) => mediaInfo(record),
  ) {
    const owner = deps.owner();
    const store = rt.jobs.store;
    if (args.idempotency_key) {
      const existing = await store.findIdempotent(owner, tool, args.idempotency_key);
      if (existing) return jobReply(existing, ctx);
    }
    const hash = createHash('sha256')
      .update(JSON.stringify([tool, RECIPE_VERSION, recipe]))
      .digest('hex')
      .slice(0, 40);
    const key = args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {};
    const known = await rt.media.findByRecipe(owner, hash);
    if (known) {
      const job = await store.create({ owner, tool, meta: { media_id: known.media_id }, ...key });
      return jobReply(
        await store.update(job, {
          status: 'completed',
          progress: 1,
          statusMessage: 'made before from the same recipe',
          result: ok((await shape(known)) as never) as never,
        }),
        ctx,
      );
    }
    const admit = await admitJob(deps.limits);
    const record = await rt.media.create(
      owner,
      { created: tool, recipe: hash, ...(from.length ? { from: [...new Set(from)] } : {}) },
      args.name ?? `${tool.split('.')[1]}-${hash.slice(0, 8)}`,
    );
    const job = await store.create({
      owner,
      tool,
      meta: { media_id: record.media_id, ...(from.length ? { inputs: from.join(',') } : {}) },
      statusMessage: `making ${record.media_id}`,
      ...key,
    });
    if ('created' in record.source) record.source.job_id = job.id;
    record.job_id = job.id;
    await rt.media.save(owner, record);
    rt.jobs.start(
      job,
      async ({ signal, progress }) => {
        const say = (f: number, m: string) => progress(f, `${record.media_id}: ${m}`);
        const share = finish ? 0.6 : 0.85;
        try {
          const made = await make(
            await rt.media.derivedDir(owner, record.media_id),
            (f, m) => say(share * f, m),
            signal,
          );
          record.file = await rt.media.own(
            owner,
            record.media_id,
            typeof made === 'string' ? made : made.file,
          );
          if (typeof made !== 'string' && made.warnings.length) record.warnings = made.warnings;
          let done = await rt.media.ingest(
            owner,
            record,
            (f, m) => say(share + 0.1 * f, m),
            signal,
          );
          if (finish)
            done = await finish(done, (f, m) => say(share + 0.1 + (0.9 - share) * f, m), signal);
          await rt.media.rememberRecipe(owner, hash, done.media_id);
          return ok((await shape(done)) as never) as never;
        } catch (error) {
          await rt.media.fail(owner, record, error);
          throw error;
        }
      },
      { lane, ...admit, ...(work ? { work } : {}) },
    );
    return jobReply(job, ctx);
  };
}

export function registerCreateTools(server: McpServer, deps: ServerDeps): void {
  const rt = deps.runtime;

  const create = mediaCreator(deps);

  /** Images and fonts the page uses, read from their imports, with fingerprints for the recipe. */
  async function assets(list: Array<{ name: string; media_id: string }>) {
    const owner = deps.owner();
    const names = new Set<string>();
    const out: Array<{ name: string; data: string; fingerprint: string }> = [];
    for (const a of list) {
      if (names.has(a.name)) throw new CfError('bad_request', `Two assets are named ${a.name}`);
      names.add(a.name);
      const record = await rt.media.get(owner, a.media_id);
      const kind = record.probe?.kind;
      if (record.status !== 'ready' || !record.file) {
        throw notReady(record, 'a page asset');
      }
      if (kind !== 'image' && kind !== 'font') {
        throw new CfError(
          'bad_request',
          `Asset ${a.name} (${a.media_id}) is ${kind ?? 'unknown'}; only images and fonts can go into a page`,
          {
            hint: 'Put video and sound on the timeline instead, under or over the graphic',
          },
        );
      }
      out.push({
        name: a.name,
        data: (await readFile(await rt.media.local(record.file))).toString('base64'),
        fingerprint: record.fingerprint ?? a.media_id,
      });
    }
    return out;
  }

  const sandbox = async (
    request: MotionRequest,
    dir: string,
    progress: (f: number, m: string) => void,
    signal: AbortSignal,
  ) => {
    const dest = join(
      dir,
      request.kind === 'still' ? 'source.png' : request.transparent ? 'source.mov' : 'source.mp4',
    );
    const { warnings } = await renderInSandbox(
      rt.config.motionUrl,
      request,
      dest,
      progress,
      signal,
    );
    return { file: dest, warnings };
  };

  const sandboxNote = rt.config.motionUrl
    ? "Runs in the sandbox: no network (inline everything, load libraries from lib/; assets are for imported files the page must show as they are, like the user's logo or a font), fixed memory and time limits. Fonts installed: Inter, Montserrat, Open Sans, Lato, Bebas Neue, Lobster Two, Comic Neue, Fira Code, DejaVu Sans, Serif and Mono, and Noto for most scripts (video://catalog/fonts lists every one); any other font goes in as an imported asset. To match a reference you were shown, rebuild it in HTML/SVG; it does not need importing. The result's warnings list what went wrong in the page: uncaught errors, console errors, files blocked or not found."
    : 'Needs the motion sandbox, which is not running on this server.';

  server.registerTool(
    'create.motion',
    {
      title: 'Create a motion graphic',
      description: [
        'Render animated HTML to a video with alpha, frame-exactly: lower thirds, animated titles, callouts, logo stings, kinetic type, generated graphics. Place the media_id with clip.add on a track above the video.',
        `Up to ${MOTION_LIMITS.maxSeconds} s, and width × height × fps × seconds up to 30 s of 1080p30.`,
        sandboxNote,
        'Long-running: returns a task, or {job_id, status, media_id} for job.get. The same recipe returns the same media, already completed with its result in result.',
      ].join(' '),
      inputSchema: CreateMotionInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Create a motion graphic'),
    },
    guard(async (args, ctx) => {
      const over = motionOverBudget(args.width, args.height, args.fps, args.duration_seconds);
      if (over) throw over;
      const files = await assets(args.assets);
      const request: MotionRequest = {
        kind: 'motion',
        html: args.html,
        width: args.width,
        height: args.height,
        fps: args.fps,
        duration: args.duration_seconds,
        transparent: args.transparent,
        assets: files.map(({ name, data }) => ({ name, data })),
      };
      const parsed = MotionRequest.safeParse(request);
      if (!parsed.success) {
        throw new CfError('limit_exceeded', parsed.error.issues[0]?.message ?? 'Too large', {
          hint: 'Lower the size, frame rate or length, or make it in parts',
        });
      }
      const recipe = {
        ...request,
        assets: files.map(({ name, fingerprint }) => [name, fingerprint]),
      };
      return create(
        ctx,
        'create.motion',
        args,
        recipe,
        (dir, progress, signal) => sandbox(request, dir, progress, signal),
        undefined,
        'sandbox',
        args.assets.map((a) => a.media_id),
      );
    }),
  );

  server.registerTool(
    'create.still',
    {
      title: 'Create a still',
      description: [
        'Render an HTML page to a PNG: title and end cards, thumbnails, overlays, designed text. Transparent where nothing is painted. Capture waits for fonts, and for window.__ready if the page sets it to a promise (up to 10 s).',
        sandboxNote,
        'Long-running: returns a task, or {job_id, status, media_id} for job.get. The same recipe returns the same media, already completed with its result in result.',
      ].join(' '),
      inputSchema: CreateStillInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Create a still'),
    },
    guard(async (args, ctx) => {
      const files = await assets(args.assets);
      const request: MotionRequest = {
        kind: 'still',
        html: args.html,
        width: args.width,
        height: args.height,
        fps: 1,
        duration: 1,
        transparent: args.transparent,
        assets: files.map(({ name, data }) => ({ name, data })),
      };
      const recipe = {
        ...request,
        assets: files.map(({ name, fingerprint }) => [name, fingerprint]),
      };
      return create(
        ctx,
        'create.still',
        args,
        recipe,
        (dir, progress, signal) => sandbox(request, dir, progress, signal),
        undefined,
        'sandbox',
        args.assets.map((a) => a.media_id),
      );
    }),
  );

  server.registerTool(
    'create.matte',
    {
      title: 'Create a matte',
      description:
        'A solid or gradient picture (PNG, any length on a timeline): backgrounds, slugs, colour washes with clip.set_blend. Gradients work like CSS: angle 180 runs top to bottom; radial reaches the corners; colours may carry alpha (#RRGGBBAA). Long-running like every create.* tool, but quick.',
      inputSchema: CreateMatteInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Create a matte'),
    },
    guard(async (args, ctx) => {
      const spec = {
        width: args.width,
        height: args.height,
        ...(args.color ? { color: args.color.toLowerCase() } : {}),
        ...(args.gradient
          ? {
              gradient: {
                ...args.gradient,
                from: args.gradient.from.toLowerCase(),
                to: args.gradient.to.toLowerCase(),
              },
            }
          : {}),
      };
      return create(ctx, 'create.matte', args, spec, async (dir, progress, signal) => {
        progress(0.2, 'drawing');
        const dest = join(dir, 'source.png');
        await renderMatte(dest, spec, signal);
        return dest;
      });
    }),
  );

  server.registerTool(
    'create.voiceover',
    {
      title: 'Create a voiceover',
      description:
        'English text spoken by a natural voice (Kokoro, local; the model downloads once) as WAV media. words (default) times each word into the media transcript (media.get include transcript). Long-running: a task, or {job_id, media_id} for job.get.',
      inputSchema: CreateVoiceoverInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Create a voiceover'),
    },
    guard(async (args, ctx) => {
      const recipe = {
        model: KOKORO.name,
        text: args.text,
        voice: args.voice,
        speed: args.speed,
        words: args.words,
      };
      return create(
        ctx,
        'create.voiceover',
        args,
        recipe,
        async (dir, progress, signal) => {
          const dest = join(dir, 'source.wav');
          await speak(args.text, dest, {
            voice: args.voice,
            speed: args.speed,
            modelsDir: rt.modelsDir,
            signal,
            onProgress: progress,
          });
          return dest;
        },
        args.words
          ? async (record, progress, signal) => {
              const transcript = await voiceWords(
                await rt.media.local(record.file as string),
                args.text,
                {
                  modelsDir: rt.modelsDir,
                  signal,
                  onProgress: (f, m) => progress(f, `timing words: ${m}`),
                },
              );
              return rt.media.saveAnalysis(deps.owner(), record.media_id, 'transcript', transcript);
            }
          : undefined,
      );
    }),
  );

  server.registerTool(
    'create.cutout',
    {
      title: 'Cut out a subject',
      description:
        'A subject without its background, local: ProRes 4444 with alpha and the sound, or a PNG, to lay over a new background. subject any (BiRefNet) cuts out products, animals or objects; people (MODNet) is fast enough for long video. region: one item by its bounds, followed; also a clip.set_mask matte. Long-running: a task, or {job_id, media_id} for job.get.',
      inputSchema: CreateCutoutInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Cut out a subject'),
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const source = await rt.media.get(owner, args.media_id);
      const p = source.probe;
      if (source.status !== 'ready' || !p) {
        throw notReady(source, 'create.cutout');
      }
      if (!p.video || (p.kind !== 'video' && p.kind !== 'image')) {
        throw new CfError('bad_request', `Media ${args.media_id} has no picture to cut out`);
      }
      const picture = await rt.media.picture(source, 'export');
      const image = p.kind === 'image';
      const region = cutoutRegion(args.region, p);
      const model: CutoutModel = region
        ? 'edgetam'
        : args.subject === 'any' || (args.subject === 'auto' && image)
          ? 'birefnet'
          : 'modnet';
      const recipe = {
        model: CUTOUT_MODELS[model],
        source: source.fingerprint ?? source.media_id,
        smooth: image || region ? 0 : args.smooth,
        ...(region ? { region } : {}),
      };
      return create(
        ctx,
        'create.cutout',
        { ...args, name: args.name ?? `${source.name} cutout` },
        recipe,
        async (dir, progress, signal) => {
          const dest = join(dir, image ? 'source.png' : 'source.mov');
          progress(0, 'matting');
          await cutout(
            {
              file: picture.path,
              width: picture.width ?? p.video?.width ?? 0,
              height: picture.height ?? p.video?.height ?? 0,
              image,
              ...(p.video?.fps ? { fps: p.video.fps } : {}),
              audio: Boolean(p.audio),
              duration: p.duration,
            },
            dest,
            {
              model,
              smooth: args.smooth,
              ...(region ? { region } : {}),
              signal,
              onProgress: (f) => progress(f, region ? 'following the item' : 'matting'),
            },
          );
          return dest;
        },
        undefined,
        'heavy',
        [source.media_id],
        p.duration ?? undefined,
      );
    }),
  );

  server.registerTool(
    'create.stabilized',
    {
      title: 'Steady shaky video',
      description:
        'A steadied copy of shaky video, local (vid.stab): one pass measures the camera shake over the whole media, a second moves each frame against a smoothed camera path. New media, ProRes with the sound, to put on the timeline in place of the shaky clip (clip.replace keeps its place and timing). Long-running: a task, or {job_id, media_id} for job.get.',
      inputSchema: CreateStabilizedInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Steady shaky video'),
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const source = await rt.media.get(owner, args.media_id);
      const p = source.probe;
      if (source.status !== 'ready' || !p) {
        throw notReady(source, 'create.stabilized');
      }
      if (p.kind !== 'video' || !p.video) {
        throw new CfError('bad_request', `Media ${args.media_id} is not a video`, {
          hint: 'Stabilising needs moving pictures; a still has no shake',
        });
      }
      const picture = await rt.media.picture(source, 'export');
      const recipe = {
        engine: 'vidstab-1',
        source: source.fingerprint ?? source.media_id,
        shakiness: args.shakiness,
        smoothing: args.smoothing,
        tripod: args.tripod,
        edges: args.edges,
      };
      return create(
        ctx,
        'create.stabilized',
        { ...args, name: args.name ?? `${source.name} steadied` },
        recipe,
        async (dir, progress, signal) => {
          const dest = join(dir, 'source.mov');
          progress(0, 'measuring shake');
          await stabilize(picture.path, dest, {
            shakiness: args.shakiness,
            smoothing: args.smoothing,
            tripod: args.tripod,
            edges: args.edges,
            duration: p.duration,
            signal,
            onProgress: progress,
          });
          return dest;
        },
        undefined,
        // vid.stab is FFmpeg on the CPU, through the render slots: engine work, not a model.
        'engine',
        [source.media_id],
        p.duration ?? undefined,
      );
    }),
  );

  server.registerTool(
    'create.upscaled',
    {
      title: 'Add resolution',
      description: `A larger copy of low-resolution video or an image with detail drawn in, local: Real-ESRGAN (realesr-general-x4v3, on the CPU) makes each frame four times the size, then it is resized to scale. Slow: on 8 cores about 1 s a frame for 320x180, 2.5 s for 640x360. Sources up to 1280x720, results up to ${UPSCALE_LIMITS.longEdge} px on the long edge. New media (ProRes with the sound, or a PNG) to put in place of the original (clip.replace keeps its place and timing). Long-running: a task, or {job_id, media_id} for job.get.`,
      inputSchema: CreateUpscaledInput,
      outputSchema: withJob(MediaInfo),
      annotations: annotations('Add resolution'),
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const source = await rt.media.get(owner, args.media_id);
      const p = source.probe;
      if (source.status !== 'ready' || !p) {
        throw new CfError('media_not_ready', `Media ${args.media_id} is still importing`);
      }
      if (!p.video || (p.kind !== 'video' && p.kind !== 'image')) {
        throw new CfError('bad_request', `Media ${args.media_id} has no picture to upscale`);
      }
      const picture = await rt.media.picture(source, 'export');
      const width = picture.width ?? p.video.width;
      const height = picture.height ?? p.video.height;
      const image = p.kind === 'image';
      const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
      const outWidth = even(width * args.scale);
      const outHeight = even(height * args.scale);
      const frames = image
        ? 1
        : (p.video.frames ?? Math.ceil(((p.duration ?? 0) * p.video.fps.num) / p.video.fps.den));
      if (width * height > UPSCALE_LIMITS.sourcePixels) {
        throw new CfError(
          'limit_exceeded',
          `create.upscaled takes pictures up to 1280x720; this one is ${width}x${height}`,
          { hint: 'It is for low-resolution sources; scale a larger one with clip.set_transform' },
        );
      }
      if (Math.max(outWidth, outHeight) > UPSCALE_LIMITS.longEdge) {
        throw new CfError(
          'limit_exceeded',
          `scale ${args.scale} would make ${outWidth}x${outHeight}; the long edge goes up to ${UPSCALE_LIMITS.longEdge}`,
          {
            hint: `Use scale ${Math.floor((UPSCALE_LIMITS.longEdge / Math.max(width, height)) * 100) / 100} or less`,
          },
        );
      }
      if (width * height * frames > UPSCALE_LIMITS.work) {
        const most = Math.floor(UPSCALE_LIMITS.work / (width * height));
        throw new CfError(
          'limit_exceeded',
          `This media has ${frames} frames of ${width}x${height}; create.upscaled takes up to ${most} at that size`,
          {
            hint: 'Export the part you need with export.video, import it and upscale that',
          },
        );
      }
      const recipe = {
        model: UPSCALE_MODEL,
        source: source.fingerprint ?? source.media_id,
        width: outWidth,
        height: outHeight,
        denoise: args.denoise,
      };
      return create(
        ctx,
        'create.upscaled',
        { ...args, name: args.name ?? `${source.name} upscaled` },
        recipe,
        async (dir, progress, signal) => {
          const dest = join(dir, image ? 'source.png' : 'source.mov');
          progress(0, 'upscaling');
          await upscale(picture.path, dest, {
            width,
            height,
            outWidth,
            outHeight,
            denoise: args.denoise,
            image,
            audio: Boolean(p.audio),
            fps: image ? null : (p.video?.fps ?? null),
            frames,
            signal,
            onProgress: (f) => progress(f, 'upscaling'),
          });
          return dest;
        },
        undefined,
        'heavy',
        [source.media_id],
      );
    }),
  );

  server.registerTool(
    'create.stems',
    {
      title: 'Separate voice and music',
      description: [
        'The sound of a video or audio file pulled apart into stems, each new audio media for clip.add: vocals (voices, spoken or sung), drums, bass, other (everything else: guitars, keys, effects, room noise) and no_vocals (all but the voice, in one file). Laid together at the same time, the four stems make the original sound again.',
        'Use it to keep only the voice (lose the music under an interview: vocals), keep only the music (take the voice out of a clip: no_vocals), turn the music down under speech (vocals and no_vocals on their own tracks, with their own gain), or take a beat or a bass line on its own.',
        `Demucs v4 (htdemucs), local, on the CPU: about a fifth of the media's length on 8 cores (a minute of sound in about 15 s). Built for music; on speech with background noise, vocals keeps the voice and other takes most of the noise. Media up to ${SOUNDS_LIMITS.stemsSeconds / 3600} hours. Each stem is a 32-bit float WAV, 44.1 kHz stereo, as long as the original; the same media and stems give the same media again while they last. Long-running: a task, or a job_id for job.get.`,
      ].join('\n'),
      inputSchema: CreateStemsInput,
      outputSchema: withJob(CreateStemsResult),
      annotations: annotations('Separate voice and music'),
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const store = rt.jobs.store;
      const source = await rt.media.get(owner, args.media_id);
      const p = source.probe;
      if (source.status !== 'ready' || !p) {
        throw notReady(source, 'create.stems');
      }
      if (!p.audio) {
        throw new CfError('bad_request', `Media ${args.media_id} has no sound to separate`);
      }
      if ((p.duration ?? 0) > SOUNDS_LIMITS.stemsSeconds) {
        throw new CfError(
          'limit_exceeded',
          `create.stems takes up to ${SOUNDS_LIMITS.stemsSeconds / 3600} hours; this media is ${Math.round(p.duration ?? 0)} s`,
          { hint: 'Export the part you need with export.video and separate that' },
        );
      }
      if (args.idempotency_key) {
        const existing = await store.findIdempotent(owner, 'create.stems', args.idempotency_key);
        if (existing) return jobReply(existing, ctx);
      }
      const stems = [...new Set(args.stems)] as Stem[];
      const hashOf = (stem: Stem) =>
        createHash('sha256')
          .update(
            JSON.stringify([
              'create.stems',
              RECIPE_VERSION,
              {
                model: SOUND_MODELS.stems,
                source: source.fingerprint ?? source.media_id,
                stem,
              },
            ]),
          )
          .digest('hex')
          .slice(0, 40);
      const known = new Map<Stem, MediaRecord>();
      for (const stem of stems) {
        const found = await rt.media.findByRecipe(owner, hashOf(stem));
        if (found) known.set(stem, found);
      }
      const reply = (records: Map<Stem, MediaRecord>) =>
        ok({
          media_id: args.media_id,
          model: SOUND_MODELS.stems,
          stems: Object.fromEntries(
            stems.map((s) => [s, mediaInfo(records.get(s) as MediaRecord)]),
          ),
        }) as never;
      const key = args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {};
      if (known.size === stems.length) {
        const job = await store.create({ owner, tool: 'create.stems', meta: {}, ...key });
        return jobReply(
          await store.update(job, {
            status: 'completed',
            progress: 1,
            statusMessage: 'made before from the same media',
            result: reply(known),
          }),
          ctx,
        );
      }
      const admit = await admitJob(deps.limits);
      const missing = stems.filter((s) => !known.has(s));
      const fresh = new Map<Stem, MediaRecord>();
      for (const stem of missing) {
        const name = args.name ? `${args.name} ${stem}` : `${source.name} ${stem}`;
        fresh.set(
          stem,
          await rt.media.create(owner, { created: 'create.stems', recipe: hashOf(stem) }, name),
        );
      }
      const job = await store.create({
        owner,
        tool: 'create.stems',
        meta: {
          inputs: source.media_id,
          ...Object.fromEntries([...fresh].map(([s, r]) => [`stem_${s}`, r.media_id])),
        },
        statusMessage: `separating ${missing.join(', ')}`,
        ...key,
      });
      for (const record of fresh.values()) {
        if ('created' in record.source) record.source.job_id = job.id;
        await rt.media.save(owner, record);
      }
      rt.jobs.start(
        job,
        async ({ signal, progress }) => {
          const first = fresh.values().next().value as MediaRecord;
          const outputs: Record<string, string> = {};
          for (const [stem, r] of fresh) {
            outputs[stem] = join(await rt.media.derivedDir(owner, r.media_id), 'source.wav');
          }
          try {
            await splitStems(await rt.media.sourceFile(source, 'export'), outputs, {
              workDir: await rt.media.derivedDir(owner, first.media_id),
              signal,
              onProgress: (f) => progress(0.9 * f, 'stems: separating'),
            });
          } catch (error) {
            for (const record of fresh.values()) await rt.media.fail(owner, record, error);
            throw error;
          }
          const done = new Map(known);
          let i = 0;
          for (const [stem, record] of fresh) {
            record.file = await rt.media.own(owner, record.media_id, outputs[stem] as string);
            const ready = await rt.media.ingest(
              owner,
              record,
              (f, m) => progress(0.9 + (0.1 * (i + f)) / fresh.size, `${stem}: ${m}`),
              signal,
            );
            await rt.media.rememberRecipe(owner, hashOf(stem), ready.media_id);
            done.set(stem, ready);
            i += 1;
          }
          return reply(done);
        },
        { lane: 'heavy', ...admit, ...(p.duration ? { work: p.duration } : {}) },
      );
      return jobReply(job, ctx);
    }),
  );

  /** A ready media with the stream a tool needs, and how long it runs. */
  const ready = async (id: string, want: 'video' | 'audio', what: string) => {
    const record = await rt.media.get(deps.owner(), id);
    const p = record.probe;
    if (record.status !== 'ready' || !p) throw notReady(record, what);
    if (want === 'video' ? !p.video || p.kind !== 'video' : !p.audio) {
      throw new CfError(
        'bad_request',
        `Media ${id} (${p.kind}) has no ${want === 'video' ? 'moving picture' : 'sound'} for ${what}`,
        {
          hint:
            want === 'video'
              ? 'video is a video of the person speaking'
              : 'audio is speech: audio media, or a video with sound',
        },
      );
    }
    return { record, duration: p.duration ?? 0 };
  };
  const inside = (
    name: string,
    range: { start_seconds: number; end_seconds: number } | undefined,
    duration: number,
  ) => {
    if (range && range.end_seconds - range.start_seconds > LIPSYNC_LIMITS.maxSeconds) {
      throw new CfError('limit_exceeded', `A span is up to ${LIPSYNC_LIMITS.maxSeconds} s`);
    }
    if (range && duration && range.start_seconds >= duration) {
      throw new CfError(
        'bad_request',
        `${name} ${range.start_seconds} is past the end (${duration} s)`,
        {
          hint: `Pick a start from 0 up to ${duration} s`,
        },
      );
    }
    const span = range
      ? {
          start: range.start_seconds,
          end: duration ? Math.min(range.end_seconds, duration) : range.end_seconds,
        }
      : undefined;
    return span;
  };

  server.registerTool(
    'create.lipsync',
    {
      title: 'Lip-sync a video to new speech',
      description: [
        "Make a person on camera say different words: their mouth is redrawn to match the speech you give (a re-recorded line, a create.voiceover, a word taken from elsewhere in the take). Runs at the user's lip-sync provider on their own key (sync. labs), and the provider bills them for each second sent. Only for the user's own footage, or people who agreed to it (cuttingfloor.ai/acceptable-use).",
        'To replace a line or swap a word, give start_seconds and end_seconds, the span of the video where it is said, and audio (with audio_start_seconds and audio_end_seconds) holding just the new words. The result is that span alone, re-synced and carrying the new speech, as long as the speech with sync_mode remap; place it over the original span (clip.add on a track above, or clip.replace) and mute the old words. Send only the span: it costs less and finishes sooner.',
        'Lip sync is for when the face stays on screen while the words change. When the speaker is off screen at that moment, or a cutaway (b-roll, the screen being talked about, a reaction) can cover the splice, the cutaway hides the edit without it.',
        "Takes minutes. Long-running: a task, or {job_id, media_id} for job.get. The same recipe returns the same media. Provider limits (plan length, credits, file size) come back as limit_exceeded with the provider's error_code.",
      ].join(' '),
      inputSchema: CreateLipsyncInput,
      outputSchema: withJob(MediaInfo),
      annotations: { ...annotations('Lip-sync a video to new speech'), openWorldHint: true },
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const mode = rt.config.mode;
      // The key is looked up before any job, held in this closure while the job runs, and never
      // written: not in the recipe, the job record or the media.
      const key = await deps.credentials.resolve(owner, 'sync');
      if (!key) throw syncKeyRequired('create.lipsync', mode, rt.config.keysUrl);
      const video = await ready(args.video, 'video', 'video');
      const audio = await ready(args.audio, 'audio', 'audio');
      const videoSpan = inside(
        'start_seconds',
        pairedSpan(args.start_seconds, args.end_seconds),
        video.duration,
      );
      const audioSpan = inside(
        'audio_start_seconds',
        pairedSpan(args.audio_start_seconds, args.audio_end_seconds, [
          'audio_start_seconds',
          'audio_end_seconds',
        ]),
        audio.duration,
      );
      const recipe = {
        provider: args.provider,
        model: args.model,
        sync_mode: args.sync_mode,
        video: video.record.fingerprint ?? video.record.media_id,
        audio: audio.record.fingerprint ?? audio.record.media_id,
        range: videoSpan ?? null,
        audio_range: audioSpan ?? null,
      };
      return create(
        ctx,
        'create.lipsync',
        { ...args, name: args.name ?? `${video.record.name} lipsync` },
        recipe,
        async (dir, progress, signal) => {
          progress(0, 'cutting out the picture and the speech');
          const picture = join(dir, 'lipsync-video.mp4');
          const speech = join(dir, 'lipsync-audio.wav');
          await excerptPicture(
            await rt.media.sourceFile(video.record, 'export'),
            picture,
            videoSpan,
            signal,
          );
          await excerptSound(
            await rt.media.sourceFile(audio.record, 'export'),
            speech,
            audioSpan,
            signal,
          );
          const dest = join(dir, 'source.mp4');
          await syncLipsync(
            {
              base: rt.config.syncUrl ?? SYNC_URL,
              key,
              video: picture,
              audio: speech,
              model: args.model,
              syncMode: args.sync_mode,
              dest,
              maxBytes: rt.config.maxDownloadBytes,
              allowPrivate: rt.config.allowPrivateUrls,
              signal,
              progress: (f, m) => progress(0.05 + 0.95 * f, m),
            },
            mode,
          );
          await Promise.all([rm(picture, { force: true }), rm(speech, { force: true })]);
          return dest;
        },
        undefined,
        // Minutes at the provider; only the excerpts are made here.
        'remote',
        [video.record.media_id, audio.record.media_id],
      );
    }),
  );
}

/**
 * A motion render over the pixel-frame budget, refused with what fits: the largest size of the
 * same shape at that length and rate, and the longest length at that size and rate.
 */
function motionOverBudget(
  width: number,
  height: number,
  fps: number,
  seconds: number,
): CfError | undefined {
  const budget = MOTION_LIMITS.maxPixelFrames;
  const asked = width * height * fps * seconds;
  if (asked <= budget) return undefined;
  const k = Math.sqrt(budget / asked);
  const even = (n: number) => Math.max(MOTION_LIMITS.minSize, Math.floor((n * k) / 2) * 2);
  const longest = Math.floor((budget / (width * height * fps)) * 10) / 10;
  return new CfError(
    'limit_exceeded',
    `Too many pixels: ${width}x${height} at ${fps} fps for ${seconds} s is ${(asked / 1e9).toFixed(2)} billion pixel-frames, over the ${(budget / 1e9).toFixed(2)} billion budget (30 s of 1080p30)`,
    {
      hint: `At ${seconds} s and ${fps} fps the largest of this shape that fits is ${even(width)}x${even(height)}; at ${width}x${height} and ${fps} fps, up to ${longest} s fits. Or lower the fps, or make it in parts`,
      detail: {
        largest_width: even(width),
        largest_height: even(height),
        longest_seconds: longest,
        max_pixel_frames: budget,
      },
    },
  );
}
