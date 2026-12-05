import * as z from 'zod/v4';
import { MediaId } from './ids.ts';

// Text: titles and captions, rendered with libass. Sizes are fractions of the frame height and
// positions fractions of the frame, so text lands the same at every render size.

// Checked at run time rather than as a schema pattern: it repeats in every colour field.
export const Colour = z
  .string()
  .refine((v) => /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v), {
    message: 'a colour is #RRGGBB or #RRGGBBAA',
  })
  .describe('#RRGGBB, or #RRGGBBAA where AA is opacity (00 clear, FF solid)');

export const TEXT_REVEALS = ['none', 'typewriter', 'word_fade', 'word_pop'] as const;
export const HIGHLIGHTS = ['none', 'fill', 'word', 'karaoke', 'pop'] as const;

/**
 * Text style. Every field is optional; a field left out takes its TEXT_DEFAULTS value. Colours
 * are #RRGGBB or #RRGGBBAA; sizes are fractions (see video://catalog/text).
 */
export const TextStyle = z
  .object({
    font: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Installed: Inter, Montserrat, Open Sans, Lato, Bebas Neue, Lobster Two, Comic Neue, Fira Code, DejaVu Sans, Serif and Mono, Noto for most scripts (video://catalog/fonts lists all); another font: font_media_id',
      ),
    font_media_id: MediaId.optional().describe('An imported font'),
    size: z.number().min(0.005).max(1).optional().describe('Of frame height'),
    color: Colour.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    x: z
      .number()
      .min(-1)
      .max(2)
      .optional()
      .describe('Of frame width, 0 = left: where the text sits, by its align side'),
    y: z
      .number()
      .min(-1)
      .max(2)
      .optional()
      .describe('Of frame height, 0 = top: where the anchor edge of the text sits'),
    anchor: z
      .enum(['top', 'middle', 'bottom'])
      .optional()
      .describe('Which edge of the text sits on y (titles default middle, captions bottom)'),
    max_width: z
      .number()
      .min(0.05)
      .max(1)
      .optional()
      .describe('Of frame width: longer text wraps onto more lines, balanced in length'),
    letter_spacing: z.number().min(-0.5).max(2).optional(),
    outline: z
      .object({
        color: Colour,
        width: z.number().min(0).max(0.5),
      })
      .nullable()
      .optional(),
    shadow: z
      .object({
        color: Colour,
        distance: z.number().min(0).max(0.5),
        blur: z.number().min(0).max(0.5).optional(),
      })
      .nullable()
      .optional(),
    box: z
      .object({
        color: Colour,
        padding: z.number().min(0).max(1),
      })
      .nullable()
      .optional(),
    highlight: z
      .object({
        mode: z
          .enum(HIGHLIGHTS)
          .describe(
            'Needs caption word timings. karaoke: each word takes color as it is spoken and keeps it; fill: likewise, sweeping across each word; word: only the word being spoken; pop: that word, growing a little',
          ),
        color: Colour,
      })
      .nullable()
      .optional(),
    reveal: z.enum(TEXT_REVEALS).optional(),
    reveal_seconds: z
      .number()
      .positive()
      .max(600)
      .optional()
      .describe('How long a reveal takes, at least one frame. Default 0.8 s'),
    max_lines: z
      .number()
      .int()
      .min(1)
      .max(20)
      .nullable()
      .optional()
      .describe(
        'At most this many lines at once: longer text shows in turn, a screenful at a time, each from its first word (by word timing, or by length without it). Lines are broken here, by the font, balanced in length; null shows it all at once',
      ),
  })
  .meta({ id: 'TextStyle' });
export type TextStyle = z.infer<typeof TextStyle>;

/**
 * What a title or caption looks like in each style field it was not given. They are published
 * (video://catalog/text) and timeline.get shows each text clip's style with them filled in, so
 * nothing about how text looks is decided out of sight.
 */
export const TEXT_DEFAULTS: Record<'title' | 'caption', TextStyle> = {
  title: {
    font: 'Inter',
    size: 0.09,
    color: '#FFFFFF',
    bold: true,
    align: 'center',
    x: 0.5,
    y: 0.5,
    anchor: 'middle',
    max_width: 0.9,
    shadow: { color: '#00000099', distance: 0.03, blur: 0.04 },
  },
  caption: {
    font: 'Inter',
    size: 0.06,
    color: '#FFFFFF',
    bold: true,
    align: 'center',
    x: 0.5,
    y: 0.9,
    anchor: 'bottom',
    max_width: 0.84,
    outline: { color: '#000000', width: 0.09 },
  },
};

/** A caption word, timed in ticks from the start of the caption's source (like media). */
export const StoredWord = z.object({
  text: z.string().max(200),
  t: z.number().int(),
  end: z.number().int(),
});
export type StoredWord = z.infer<typeof StoredWord>;

/**
 * A styled run inside one title or caption: its words first_word to last_word (counted from 0,
 * the caption's timed words or the text split at spaces and line breaks) take these fields over
 * the clip's style. A later span wins where spans overlap.
 */
export const TextSpan = z
  .object({
    first_word: z.number().int().min(0).max(10_000),
    last_word: z.number().int().min(0).max(10_000),
    color: Colour.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    size: z.number().min(0.005).max(1).optional().describe('Of frame height'),
  })
  .meta({ id: 'TextSpan' });
export type TextSpan = z.infer<typeof TextSpan>;

export const TextSpans = z
  .array(TextSpan)
  .max(500)
  .describe(
    'Style part of the text: each span restyles words first_word to last_word (from 0: the timed words, or the text split at spaces), e.g. one word in yellow',
  );

/** The words a title or caption is counted in for spans: its timed words, or its text split. */
export function textWords(clip: {
  text: string;
  words?: Array<{ text: string }> | undefined;
}): string[] {
  return clip.words?.length
    ? clip.words.map((w) => w.text)
    : clip.text.split(/\s+/).filter((w) => w.length);
}
