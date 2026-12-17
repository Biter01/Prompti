/** Small text helpers that mirror the Python standard library used by the reference implementation. */

const WHITESPACE_ONLY = /^[ \t]+$/gm;
const LEADING_WHITESPACE = /^([ \t]*)(?:[^ \t\n])/gm;

/** Port of Python's `textwrap.dedent`. */
export function dedent(text: string): string {
  let margin: string | undefined;
  text = text.replace(WHITESPACE_ONLY, "");
  for (const match of text.matchAll(LEADING_WHITESPACE)) {
    const indent = match[1] ?? "";
    if (margin === undefined) {
      margin = indent;
    } else if (indent.startsWith(margin)) {
      // current line is more deeply indented: no change
    } else if (margin.startsWith(indent)) {
      margin = indent;
    } else {
      let i = 0;
      while (i < margin.length && i < indent.length && margin[i] === indent[i]) i++;
      margin = margin.slice(0, i);
    }
  }
  if (margin) {
    const escaped = margin.replace(/\t/g, "\\t");
    text = text.replace(new RegExp(`^${escaped}`, "gm"), "");
  }
  return text;
}

/** Python `str.strip(chars)` for a set of characters. */
export function stripChars(text: string, chars: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text[start] as string)) start++;
  while (end > start && chars.includes(text[end - 1] as string)) end--;
  return text.slice(start, end);
}

/** Characters for which Python's `str.isspace()` is true (no BOM, unlike JavaScript's `\s`). */
const PY_SPACE = "\\t\\n\\v\\f\\r\\u001c-\\u001f \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const TRAILING_SPACE = new RegExp(`[${PY_SPACE}]+$`, "u");
const ONLY_SPACE = new RegExp(`^[${PY_SPACE}]*$`, "u");

/** Python `str.rstrip()` without arguments. */
export function rstrip(text: string): string {
  return text.replace(TRAILING_SPACE, "");
}

export const isAlpha = (ch: string): boolean => /^\p{L}$/u.test(ch);
export const isDigit = (ch: string): boolean => /^\p{Nd}$/u.test(ch);
export const isAlnum = (ch: string): boolean => /^[\p{L}\p{N}]$/u.test(ch);

/** Number of Unicode code points, like Python's `len(str)`. */
export function codePointLength(text: string): number {
  return [...text].length;
}

/** Python `not s.strip()`: true when the text consists of whitespace only (`str.isspace`). */
export function isBlank(text: string): boolean {
  return ONLY_SPACE.test(text);
}
