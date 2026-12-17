/**
 * Lexer: splits the source into tokens.
 *
 * Token kinds:
 *   LBRACE {   RBRACE }   LBRACK [   RBRACK ]   COMMA ,   COLON :   DOT .
 *   ARROW ->
 *   STRING "..." or """...""" (multi-line)
 *   NUMBER 42, 3.5
 *   IDENT  identifier (also keywords such as component, task, true)
 *   EOF
 *
 * Comments start with `#` or `//` and run to the end of the line. They are not tokens,
 * but they are collected so that tools can keep them with the node that follows.
 *
 * The lexer is error tolerant: it records errors and keeps going, so that an editor still
 * gets a token stream for half-written text.
 */
import type { Comment } from "./ast.js";
import type { Diagnostic, Position } from "./diagnostics.js";
import { dedent, isAlnum, isAlpha, isDigit, rstrip, stripChars } from "./text.js";

export type TokenKind =
  | "LBRACE" | "RBRACE" | "LBRACK" | "RBRACK" | "COMMA" | "COLON" | "DOT" | "ARROW"
  | "STRING" | "NUMBER" | "IDENT" | "EOF";

export interface Token {
  readonly kind: TokenKind;
  /** Identifier text, decoded string value, or number source text. */
  readonly value: string;
  readonly pos: Position;
  readonly start: number;
  readonly end: number;
}

const PUNCT: Record<string, TokenKind> = {
  "{": "LBRACE",
  "}": "RBRACE",
  "[": "LBRACK",
  "]": "RBRACK",
  ",": "COMMA",
  ":": "COLON",
  ".": "DOT",
};

const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", n: "\n", t: "\t" };

/** Unifies line endings and removes a byte order mark, like the reference implementation. */
export function normalizeSource(source: string): string {
  let text = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (text.startsWith("\ufeff")) text = text.slice(1);
  return text;
}

export interface LexResult {
  readonly tokens: Token[];
  readonly comments: Comment[];
  readonly errors: Diagnostic[];
}

class Lexer {
  private i = 0;
  private line = 1;
  private col = 1;
  readonly tokens: Token[] = [];
  readonly comments: Comment[] = [];
  readonly errors: Diagnostic[] = [];

  constructor(private readonly src: string) {}

  // ------------------------------------------------------------ helpers
  /** Code point at the current position plus `offset` code points ("" at the end). */
  private peek(offset = 0): string {
    let j = this.i;
    for (let k = 0; k < offset && j < this.src.length; k++) {
      j += (this.src.codePointAt(j) ?? 0) > 0xffff ? 2 : 1;
    }
    if (j >= this.src.length) return "";
    return String.fromCodePoint(this.src.codePointAt(j) as number);
  }

  private advance(): string {
    const ch = String.fromCodePoint(this.src.codePointAt(this.i) as number);
    this.i += ch.length;
    if (ch === "\n") {
      this.line += 1;
      this.col = 1;
    } else {
      this.col += 1;
    }
    return ch;
  }

  private pos(): Position {
    return { line: this.line, col: this.col };
  }

  private error(message: string, pos: Position, start: number, end: number): void {
    this.errors.push({ level: "error", message, pos, span: { start, end } });
  }

  private push(kind: TokenKind, value: string, pos: Position, start: number): void {
    this.tokens.push({ kind, value, pos, start, end: this.i });
  }

  // ------------------------------------------------------------ main loop
  run(): void {
    for (;;) {
      this.skipSpaceAndComments();
      if (this.i >= this.src.length) {
        this.tokens.push({ kind: "EOF", value: "", pos: this.pos(), start: this.i, end: this.i });
        return;
      }
      const ch = this.peek();
      const pos = this.pos();
      const start = this.i;
      if (ch === "-" && this.peek(1) === ">") {
        this.advance();
        this.advance();
        this.push("ARROW", "->", pos, start);
      } else if (ch in PUNCT) {
        this.advance();
        this.push(PUNCT[ch] as TokenKind, ch, pos, start);
      } else if (ch === '"') {
        this.string();
      } else if (isDigit(ch) || (ch === "-" && isDigit(this.peek(1)))) {
        this.number();
      } else if (isAlpha(ch) || ch === "_") {
        this.ident();
      } else {
        this.advance();
        this.error(`Unexpected character ${pyRepr(ch)}`, pos, start, this.i);
      }
    }
  }

  private skipSpaceAndComments(): void {
    while (this.i < this.src.length) {
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\n") {
        this.advance();
      } else if (ch === "#" || (ch === "/" && this.peek(1) === "/")) {
        const pos = this.pos();
        const start = this.i;
        while (this.i < this.src.length && this.peek() !== "\n") this.advance();
        this.comments.push({ text: this.src.slice(start, this.i), pos, span: { start, end: this.i } });
      } else {
        return;
      }
    }
  }

  private ident(): void {
    const pos = this.pos();
    const start = this.i;
    while (isAlnum(this.peek()) || this.peek() === "_") this.advance();
    this.push("IDENT", this.src.slice(start, this.i), pos, start);
  }

  private number(): void {
    const pos = this.pos();
    const start = this.i;
    if (this.peek() === "-") this.advance();
    while (isDigit(this.peek())) this.advance();
    if (this.peek() === "." && isDigit(this.peek(1))) {
      this.advance();
      while (isDigit(this.peek())) this.advance();
    }
    this.push("NUMBER", this.src.slice(start, this.i), pos, start);
  }

  private string(): void {
    const pos = this.pos();
    const start = this.i;
    if (this.src.startsWith('"""', this.i)) {
      this.push("STRING", this.tripleString(pos, start), pos, start);
      return;
    }
    this.advance(); // opening "
    let chars = "";
    for (;;) {
      if (this.i >= this.src.length || this.peek() === "\n") {
        this.error('Unterminated string (use """...""" for multi-line text)', pos, start, this.i);
        this.push("STRING", chars, pos, start);
        return;
      }
      const ch = this.advance();
      if (ch === '"') {
        this.push("STRING", chars, pos, start);
        return;
      }
      chars += ch === "\\" ? this.escape() : ch;
    }
  }

  private tripleString(pos: Position, start: number): string {
    for (let k = 0; k < 3; k++) this.advance();
    let chars = "";
    for (;;) {
      if (this.i >= this.src.length) {
        this.error('Unterminated multi-line string (""" missing)', pos, start, this.i);
        break;
      }
      if (this.src.startsWith('"""', this.i)) {
        for (let k = 0; k < 3; k++) this.advance();
        break;
      }
      const ch = this.advance();
      chars += ch === "\\" ? this.escape() : ch;
    }
    // Drop the first line break after """ and the common indentation
    let text = chars;
    if (text.startsWith("\n")) text = text.slice(1);
    text = dedent(text);
    return rstrip(stripChars(text, "\n"));
  }

  private escape(): string {
    const pos = this.pos();
    const start = this.i;
    if (this.i >= this.src.length) {
      this.error("Escape sequence at end of file", pos, start, start);
      return "";
    }
    const ch = this.advance();
    const replacement = ESCAPES[ch];
    if (replacement === undefined) {
      this.error(`Unknown escape sequence \\${ch}`, pos, start, this.i);
      return ch;
    }
    return replacement;
  }
}

/** Python-like `repr` of a single character, used in messages. */
function pyRepr(ch: string): string {
  return ch === "'" ? `"'"` : `'${ch}'`;
}

/** Tokenizes normalized source text. */
export function tokenize(source: string): LexResult {
  const lexer = new Lexer(source);
  lexer.run();
  return { tokens: lexer.tokens, comments: lexer.comments, errors: lexer.errors };
}
