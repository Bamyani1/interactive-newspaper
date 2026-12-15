// OCR left "None"/"null" in some byline and writer-position fields, a few
// bylines that are really body text, and letters signed by dozens of people.

const EMPTY = /^(?:null|none|n\/a|undefined)?$/i;
const SENTENCE_WORD =
  /\b(?:will|is|are|was|were|has|have|had|that|which|would|been|we|our|this|these|their|there|when|because)\b/;
const NAME_SPLIT = /\s*,\s*(?:and\s+)?|\s+and\s+/;
const MAX_NAMES = 6;
const NAMES_SHOWN = 3;

// "The Transcript" under a byline says only where the story ran (owner's call, 2026-12-14)
const PAPER_ONLY = /^(?:the\s+)?transcript(?:\s+staff)?$/i;

export function cleanWriterPosition(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return EMPTY.test(text) || PAPER_ONLY.test(text) ? null : text;
}

export function cleanByline(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  if (EMPTY.test(text)) return null;
  const long = text.split(/\s+/).length > 6 || text.length > 60;
  if (long && (/^[a-z]/.test(text) || SENTENCE_WORD.test(text))) return null;
  const names = text.split(NAME_SPLIT).filter(Boolean);
  if (names.length > MAX_NAMES) {
    return `${names.slice(0, NAMES_SHOWN).join(", ")} and ${names.length - NAMES_SHOWN} others`;
  }
  return text;
}
