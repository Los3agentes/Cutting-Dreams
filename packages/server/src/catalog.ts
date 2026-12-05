import { installedFonts, presetCatalog } from '@cuttingfloor/engine';
import {
  BLEND_MODES,
  type BlendMode,
  DEVICES,
  type DeviceParam,
  type DeviceSpec,
  EASES,
  EFFECTS,
  type HIGHLIGHTS,
  type IN_OUT_ANIMATIONS,
  type LOOP_ANIMATIONS,
  MASK_SHAPES,
  type MaskShape,
  SOUND_LABELS,
  TEXT_DEFAULTS,
  type TEXT_REVEALS,
  type TransitionKind,
} from '@cuttingfloor/schema';
import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
} from '@modelcontextprotocol/server';
import { SOUND_EFFECTS, SOUND_EFFECTS_URL } from './sound-effects.ts';

// Catalogues are data, not tools: the names a tool accepts plus what each one does, read as
// resources so tool definitions stay small (spec §21.5).

const BLEND: Record<BlendMode, string> = {
  normal: 'Covers what is below',
  add: 'Adds light; black disappears (glows, light leaks)',
  multiply: 'Darkens; white disappears (shadows, paper textures)',
  screen: 'Lightens; black disappears (flares, smoke, sparks)',
  overlay: 'Multiply on darks, screen on lights (contrast textures)',
  darken: 'Keeps the darker of the two',
  lighten: 'Keeps the lighter of the two',
  color_dodge: 'Brightens below by the clip, strongly',
  color_burn: 'Darkens below by the clip, strongly',
  hard_light: 'Overlay driven by the clip',
  soft_light: 'Gentle overlay',
  difference: 'Absolute difference; inverts under white',
  exclusion: 'Softer difference',
};

const MASKS: Record<MaskShape, string> = {
  rectangle: 'x, y, width, height, rotation, corner_radius',
  ellipse: 'x, y, width, height, rotation',
  linear: 'Keeps everything below a line through x, y; rotation turns the line',
  mirror: 'Keeps a band of thickness height through x, y; rotation turns it',
  heart: 'x, y, width, height, rotation',
  star: 'Five points; x, y, width, height, rotation',
  polygon:
    'points: [[x, y], ...] corners in the fitted frame, or {keyframes: [{at_seconds, points}]}',
  matte:
    'media_id: a picture or video whose alpha (or brightness) is the selection, frame by frame, e.g. a create.cutout result',
};

const IN_OUT: Record<(typeof IN_OUT_ANIMATIONS)[number], string> = {
  fade: 'Opacity from 0',
  zoom_in: 'Grows into place while fading in; as an exit, grows while fading out',
  zoom_out: 'Shrinks into place while fading in; as an exit, shrinks away',
  slide_left: 'Moves left into place from the right; as an exit, leaves to the left',
  slide_right: 'Moves right into place from the left; as an exit, leaves to the right',
  slide_up: 'Rises into place from below; as an exit, leaves upwards',
  slide_down: 'Drops into place from above; as an exit, leaves downwards',
  pop: 'Scales up from nothing with an overshoot',
  spin: 'Turns a full circle while growing',
  drop: 'Falls in and bounces',
};

const LOOPS: Record<(typeof LOOP_ANIMATIONS)[number], string> = {
  pulse: 'Breathes in size',
  sway: 'Rocks side to side',
  shake: 'Jitters in place (camera shake)',
  float: 'Bobs up and down',
  spin: 'Turns continuously; strength sets turns per period',
  flicker: 'Dims at random',
};

const TRANSITIONS: Record<TransitionKind, string> = {
  dissolve: 'The next clip fades in over the last',
  dip_to_black: 'Fades to black and up into the next clip',
  dip_to_white: 'Fades to white and back down into the next clip',
  wipe_left: 'An edge moves left, revealing the next clip from the right',
  wipe_right: 'An edge moves right, revealing the next clip from the left',
  wipe_up: 'An edge moves up, revealing the next clip from the bottom',
  wipe_down: 'An edge moves down, revealing the next clip from the top',
  slide_left: 'The next clip slides in from the right, over the last',
  slide_right: 'The next clip slides in from the left, over the last',
  slide_up: 'The next clip slides up from below, over the last',
  slide_down: 'The next clip slides down from above, over the last',
  push_left: 'The next clip pushes the last out to the left',
  push_right: 'The next clip pushes the last out to the right',
  push_up: 'The next clip pushes the last out upwards',
  push_down: 'The next clip pushes the last out downwards',
  zoom_in: 'The next clip grows into place as it fades in',
  zoom_out: 'The last clip grows away as the next fades in',
  iris: 'The next clip opens from a circle in the centre',
  spin: 'The next clip spins in from small',
  crossfade: 'Audio only: equal-power fade from one clip into the next',
};

const HIGHLIGHT_TEXT: Record<(typeof HIGHLIGHTS)[number], string> = {
  none: 'No highlight',
  karaoke: 'Each word turns to the highlight colour as it is spoken, and stays',
  fill: 'Like karaoke, but the colour sweeps across each word',
  word: 'Only the word being spoken is in the highlight colour',
  pop: 'The word being spoken is in the highlight colour and grows a little',
};

const REVEAL_TEXT: Record<(typeof TEXT_REVEALS)[number], string> = {
  none: 'All at once',
  typewriter: 'Letter by letter over reveal_seconds',
  word_fade: 'Word by word, each fading in',
  word_pop: 'Word by word, each popping up from nothing',
};

/** A device param as the catalogue gives it: its range or values, default and what it does. */
function deviceParam(p: DeviceParam): Record<string, unknown> {
  const required = 'required' in p && p.required ? { required: true } : {};
  if (p.kind === 'number') {
    return {
      range: [p.min, p.max],
      ...(p.unit ? { unit: p.unit } : {}),
      ...(p.required ? {} : { default: p.default }),
      ...required,
      ...(p.integer ? { integer: true } : {}),
      automatable: Boolean(p.automatable),
      about: p.about,
    };
  }
  if (p.kind === 'choice') {
    return {
      one_of: p.values,
      ...(p.required ? {} : { default: p.default }),
      ...required,
      about: p.about,
    };
  }
  if (p.kind === 'boolean') {
    return {
      boolean: true,
      ...(p.required ? {} : { default: p.default }),
      ...required,
      about: p.about,
    };
  }
  if (p.kind === 'media') return { media_id: true, ...required, about: p.about };
  if (p.kind === 'pitch') return { pitch: true, ...required, about: p.about };
  if (p.kind === 'group') {
    return { group: deviceParams(p.params), ...required, about: p.about };
  }
  return { list: deviceParams(p.item), items: [p.min, p.max], ...required, about: p.about };
}

const deviceParams = (params: Record<string, DeviceParam>) =>
  Object.fromEntries(Object.entries(params).map(([k, p]) => [k, deviceParam(p)]));

const deviceEntry = (spec: DeviceSpec) => ({
  about: spec.about,
  params: deviceParams(spec.params),
  ...(spec.sounds ? { pitches: spec.sounds } : {}),
});

const DEVICE_LIST = Object.entries(DEVICES);

const CATALOGS: Record<string, { title: string; body: unknown | (() => Promise<unknown>) }> = {
  presets: {
    title: 'Export presets',
    body: {
      note: 'export.video {preset, overrides?}. overrides: width/height (a box; aspect kept), fps, bitrate (e.g. "8M") or crf, where the preset takes them. export.timeline writes fcpxml, otio, edl, srt or vtt.',
      presets: presetCatalog(),
    },
  },
  effects: {
    title: 'Effects',
    body: {
      note: "filter.add {clip_id | track_id | timeline: true, name, params}. Video effects go on video clips, tracks or the timeline (and adjustment clips); audio effects on audio. Effects run in order, so order changes the result: on each clip its track's effects, then its own, each in the order added; the timeline's apply to the finished picture or mix. Numbers marked animatable take {keyframes: [{at_seconds, value, ease}]} (seconds from the clip start); the rest are constants.",
      effects: Object.fromEntries(
        Object.entries(EFFECTS).map(([name, spec]) => [
          name,
          {
            kind: spec.kind,
            about: spec.about,
            params: Object.fromEntries(
              Object.entries(spec.params).map(([k, p]) => [
                k,
                p.kind === 'number'
                  ? {
                      range: [p.min, p.max],
                      default: p.default,
                      animatable: Boolean(p.animatable),
                      about: p.about,
                    }
                  : p.kind === 'choice'
                    ? { one_of: p.values, default: p.default, about: p.about }
                    : p.kind === 'colour'
                      ? { colour: true, default: p.default, about: p.about }
                      : { media_id: true, about: p.about },
              ]),
            ),
          },
        ]),
      ),
    },
  },
  devices: {
    title: 'Score devices',
    body: {
      note: "score.add_device {part_id | master: true, name, params}. A part sounds through its devices in order: its instruments first (every one plays every note of the part), then its effects in the order added; the master takes effects only. A param left out takes its default (score.get shows every param applied); one with no default is off, or the instrument's own. A pitch is a MIDI number (decimals allowed) or a name such as C3 (C4 is 60). Numbers marked automatable move over time with score.set_automation, named by their path (filter.cutoff_hz, bands[0].gain_db). On a drum kit, pitches says which pitch plays what; any other pitch is silent.",
      instruments: Object.fromEntries(
        DEVICE_LIST.filter(([, s]) => s.kind === 'instrument').map(([n, s]) => [n, deviceEntry(s)]),
      ),
      effects: Object.fromEntries(
        DEVICE_LIST.filter(([, s]) => s.kind === 'effect').map(([n, s]) => [n, deviceEntry(s)]),
      ),
    },
  },
  text: {
    title: 'Text styles',
    body: {
      note: 'Sizes are fractions of the frame height (size) or of the text size (outline, shadow, box padding, letter_spacing); x, y and max_width are fractions of the frame. A style field left out takes its value from defaults (title or caption); timeline.get shows the full style of each text clip. Set any field to change it, or null to turn off an outline, shadow, box or highlight. Highlights need caption word timings. max_lines caps the lines shown at once: longer text shows a screenful at a time, broken into balanced lines by the widths of the font. To style part of a text (one word in another colour, bold or size), give the clip spans: {first_word, last_word, color, bold, italic, underline, size}, words counted from 0.',
      defaults: TEXT_DEFAULTS,
      highlight: HIGHLIGHT_TEXT,
      reveal: REVEAL_TEXT,
    },
  },
  fonts: {
    title: 'Fonts',
    body: async () => ({
      note: 'Families text styles can name. Import other .ttf/.otf files with media.import and set font_media_id.',
      families: await installedFonts(),
    }),
  },
  transitions: {
    title: 'Transitions',
    body: {
      note: 'transition.add at the cut after a clip, centred on the cut. Linked audio gets a crossfade automatically.',
      kinds: TRANSITIONS,
    },
  },
  sounds: {
    title: 'Sounds',
    body: {
      note: 'media.analyze {kind: "sounds", labels} names sounds from this list (AudioSet-strong, 447 sounds) until 2026-12-13, when it goes. media.listen finds any sound described in words.',
      labels: SOUND_LABELS,
    },
  },
  eases: {
    title: 'Keyframe easing',
    body: {
      note: "A keyframe's ease shapes the move from it to the next keyframe. Default linear. _in starts slow, _out ends slow, _in_out both. hold keeps its value, then jumps at the next keyframe.",
      eases: EASES,
    },
  },
  blend_modes: {
    title: 'Blend modes',
    body: Object.fromEntries(BLEND_MODES.map((m) => [m, BLEND[m]])),
  },
  mask_shapes: {
    title: 'Mask shapes',
    body: {
      note: "Positions and sizes are fractions (0–1) of the clip's fitted frame: a box the shape of the sequence with the picture fitted inside it (bars where the shapes differ), before the clip's scale and position. A picture the sequence's shape fills it; a narrower one fills (its aspect / the sequence's) of its width, centred; a wider one (the sequence's aspect / its) of its height. feather is a fraction of the picture's short side.",
      shapes: Object.fromEntries(MASK_SHAPES.map((m) => [m, MASKS[m]])),
    },
  },
  sound_effects: {
    title: 'Sound effects',
    body: {
      note: `A few meme and hype sounds to put on an audio track: media.import {source: {url}} with the url here, then clip.add. CC0 or made by cuttingfloor, free to use. Each is about -14 LUFS at its loudest. The whole sound library (footsteps, impacts, ambiences, weather, crowds, creatures, vehicles…) is sounds.list, searched by description.`,
      sounds: Object.fromEntries(
        Object.entries(SOUND_EFFECTS).map(([name, s]) => [
          name,
          { ...s, url: `${SOUND_EFFECTS_URL}/${name}.wav` },
        ]),
      ),
    },
  },
  animations: {
    title: 'Animation presets',
    body: {
      note: 'Presets layer over the clip transform: in runs from the clip start, out ends at the clip end, loop repeats every period_seconds (default 1) at strength (default 1), over the whole clip or from start_seconds to end_seconds of it (seconds from the clip start).',
      in_out: IN_OUT,
      loop: LOOPS,
    },
  },
};

export function registerCatalogs(server: McpServer): void {
  server.registerResource(
    'catalog',
    new ResourceTemplate('video://catalog/{name}', {
      list: async () => ({
        resources: Object.entries(CATALOGS).map(([name, c]) => ({
          uri: `video://catalog/${name}`,
          name,
          title: c.title,
          mimeType: 'application/json',
        })),
      }),
    }),
    {
      title: 'Catalogues',
      description: `Names tools accept and what each does: ${Object.keys(CATALOGS).join(', ')}`,
      mimeType: 'application/json',
    },
    async (uri, vars) => {
      const entry = CATALOGS[String(vars.name)];
      if (!entry) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `Unknown catalogue ${String(vars.name)}; try ${Object.keys(CATALOGS).join(', ')}`,
        );
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(
              typeof entry.body === 'function' ? await entry.body() : entry.body,
            ),
          },
        ],
      };
    },
  );
}
