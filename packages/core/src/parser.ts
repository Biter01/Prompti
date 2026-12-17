/**
 * Recursive descent parser.
 *
 * Grammar (EBNF):
 *
 *   document   = [ settings ] { task | component | existing | relation } EOF
 *   settings   = "settings" "{" { property | keyword | section } "}"
 *   keyword    = "keyword" IDENT "{" { property } "}"
 *   section    = "section" IDENT "{" { property } "}"
 *   task       = "task" IDENT "{" { property | component } "}"
 *   component  = "component" IDENT "{" { property | component } "}"
 *   existing   = "existing" IDENT "{" { property | component } "}"
 *   relation   = "communicates" path "->" path "via" ( IDENT | STRING )
 *                [ "{" { property } "}" ]
 *   property   = IDENT ":" value
 *   value      = STRING | NUMBER | "true" | "false" | path | list
 *   path       = IDENT { "." IDENT }
 *   list       = "[" [ value { "," value } [ "," ] ] "]"
 *
 * Structural rules enforced by the parser:
 *   - settings at most once and only at the start
 *   - tasks cannot be nested (not inside components either)
 *   - existing and communicates only at the top level
 *   - keywords cannot be used as property names
 *
 * Whether tasks and loose components are mixed is checked by the validator, so that all
 * errors can be reported together.
 *
 * The parser is error tolerant: after an error it skips to the next statement and keeps
 * going, so that an editor gets a (partial) tree for half-written text. The first error is
 * always the one the reference implementation reports.
 */
import type {
  Comment,
  Component,
  Document,
  KeywordDecl,
  ListValue,
  PathValue,
  Property,
  Relation,
  SectionDecl,
  Settings,
  StringValue,
  Task,
  Value,
} from "./ast.js";
import { dotted, linkParents } from "./ast.js";
import type { Diagnostic, Position, Span } from "./diagnostics.js";
import { normalizeSource, tokenize, type Token, type TokenKind } from "./lexer.js";

export const RESERVED: ReadonlySet<string> = new Set([
  "settings", "task", "component", "keyword", "section", "existing", "communicates", "via",
  "true", "false",
]);

const TOKEN_NAMES: Record<TokenKind, string> = {
  LBRACE: "'{'",
  RBRACE: "'}'",
  LBRACK: "'['",
  RBRACK: "']'",
  COMMA: "','",
  COLON: "':'",
  DOT: "'.'",
  ARROW: "'->'",
  STRING: "string",
  NUMBER: "number",
  IDENT: "identifier",
  EOF: "end of file",
};

function describe(tok: Token): string {
  if (tok.kind === "IDENT") return `'${tok.value}'`;
  if (tok.kind === "STRING") return "string";
  return TOKEN_NAMES[tok.kind];
}

/** Internal: aborts the current statement; the error has already been recorded. */
class Abort extends Error {}

const STATEMENT_WORDS = new Set([
  "settings", "task", "component", "existing", "communicates", "keyword", "section",
]);

export interface ParseResult {
  readonly document: Document;
  /** Lexer and parser errors, in the order the reference implementation would find them. */
  readonly errors: Diagnostic[];
}

class Parser {
  private i = 0;
  readonly errors: Diagnostic[] = [];

  constructor(private readonly toks: Token[]) {}

  // ------------------------------------------------------------ helpers
  private get cur(): Token {
    return this.toks[this.i] as Token;
  }

  /** Kind of the current token (a method, so TypeScript does not keep a narrowed type). */
  private kind(): TokenKind {
    return this.cur.kind;
  }

  private peekTok(offset = 1): Token {
    return this.toks[Math.min(this.i + offset, this.toks.length - 1)] as Token;
  }

  private next(): Token {
    const tok = this.cur;
    if (tok.kind !== "EOF") this.i += 1;
    return tok;
  }

  /** End offset of the last consumed token. */
  private get lastEnd(): number {
    return this.i > 0 ? (this.toks[this.i - 1] as Token).end : 0;
  }

  private fail(message: string, pos: Position, span?: Span): never {
    const s = span ?? { start: this.cur.start, end: this.cur.end };
    this.errors.push({ level: "error", message, pos, span: s });
    throw new Abort(message);
  }

  private expect(kind: TokenKind, context = ""): Token {
    if (this.cur.kind !== kind) {
      const where = context ? ` ${context}` : "";
      this.fail(`${TOKEN_NAMES[kind]} expected${where}, found: ${describe(this.cur)}`, this.cur.pos);
    }
    return this.next();
  }

  private isWord(word: string): boolean {
    return this.cur.kind === "IDENT" && this.cur.value === word;
  }

  private name(what: string): Token {
    const tok = this.expect("IDENT", `as the name of ${what}`);
    if (RESERVED.has(tok.value)) {
      this.fail(`'${tok.value}' is reserved and cannot be used as a name`, tok.pos, tok);
    }
    return tok;
  }

  /** Skips to the start of the next statement or to the `}` closing the current block. */
  private synchronize(startIndex: number): void {
    if (this.i === startIndex) this.next();
    let depth = 0;
    while (this.cur.kind !== "EOF") {
      const tok = this.cur;
      if (tok.kind === "LBRACE") depth += 1;
      else if (tok.kind === "RBRACE") {
        if (depth === 0) return;
        depth -= 1;
      } else if (depth === 0 && tok.kind === "IDENT") {
        if (STATEMENT_WORDS.has(tok.value) || this.peekTok().kind === "COLON") return;
      }
      this.next();
    }
  }

  /** Runs one statement; on error, records it and skips to the next statement. */
  private statement(run: () => void): void {
    const start = this.i;
    try {
      run();
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
      this.synchronize(start);
    }
  }

  // ------------------------------------------------------------ document
  parseDocument(source: string, comments: Comment[]): Document {
    let settings: Settings | undefined;
    const tasks: Task[] = [];
    const components: Component[] = [];
    const existing: Component[] = [];
    const relations: Relation[] = [];
    const items: (Task | Component | Relation)[] = [];
    let firstTaskPos: Position | undefined;
    let firstComponentPos: Position | undefined;

    if (this.isWord("settings")) {
      this.statement(() => {
        settings = this.settings();
      });
    }

    while (this.cur.kind !== "EOF") {
      this.statement(() => {
        if (this.isWord("task")) {
          const task = this.task();
          tasks.push(task);
          items.push(task);
          firstTaskPos ??= task.pos;
        } else if (this.isWord("component")) {
          const comp = this.component(false);
          components.push(comp);
          items.push(comp);
          firstComponentPos ??= comp.pos;
        } else if (this.isWord("existing")) {
          const comp = this.component(true);
          existing.push(comp);
          items.push(comp);
        } else if (this.isWord("communicates")) {
          const rel = this.relation();
          relations.push(rel);
          items.push(rel);
        } else if (this.isWord("settings")) {
          this.fail(
            settings ? "settings may only appear once" : "settings must be at the start of the file",
            this.cur.pos,
          );
        } else if (this.cur.kind === "IDENT" && this.peekTok().kind === "COLON") {
          this.fail(`Property '${this.cur.value}' is outside of a component`, this.cur.pos);
        } else if (this.cur.kind === "IDENT" && this.looksLikeRelation()) {
          this.fail(
            "A connection starts with 'communicates', e.g. communicates A -> B via HTTP",
            this.cur.pos,
          );
        } else if (this.cur.kind === "RBRACE") {
          this.fail("Unexpected '}' without a matching '{'", this.cur.pos);
        } else {
          this.fail(
            `'task', 'component', 'existing' or 'communicates' expected, found: ${describe(this.cur)}`,
            this.cur.pos,
          );
        }
      });
      // A stray '}' at the top level would stop synchronization; consume it.
      if (this.cur.kind === "RBRACE") this.next();
    }

    return {
      source,
      settings,
      tasks,
      components,
      firstTaskPos,
      firstComponentPos,
      existing,
      relations,
      comments,
      items,
    };
  }

  /** Does `A -> B` or `A communicates B` start here? (for error messages) */
  private looksLikeRelation(): boolean {
    let j = this.i + 1;
    while (j + 1 < this.toks.length && (this.toks[j] as Token).kind === "DOT") j += 2;
    const tok = this.toks[Math.min(j, this.toks.length - 1)] as Token;
    return tok.kind === "ARROW" || (tok.kind === "IDENT" && tok.value === "communicates");
  }

  private onlyTopLevel(where: string): never {
    return this.fail(
      `'${this.cur.value}' cannot appear in ${where} (only at the top level)`,
      this.cur.pos,
    );
  }

  // ------------------------------------------------------------ blocks
  /** Parses `{ … }` statements until the closing brace; returns the body span. */
  private block(
    open: Token,
    missing: string,
    each: () => void,
  ): Span {
    const bodyStart = open.end;
    while (this.cur.kind !== "RBRACE") {
      if (this.cur.kind === "EOF") {
        this.errors.push({
          level: "error",
          message: missing,
          pos: open.pos,
          span: { start: open.start, end: open.end },
        });
        return { start: bodyStart, end: this.cur.start };
      }
      this.statement(each);
    }
    const close = this.next();
    return { start: bodyStart, end: close.start };
  }

  private settings(): Settings {
    const kw = this.next();
    const open = this.expect("LBRACE", "after 'settings'");
    const properties: Property[] = [];
    const keywords: KeywordDecl[] = [];
    const sections: SectionDecl[] = [];
    const bodySpan = this.block(open, "'}' missing: settings block is not closed", () => {
      if (this.isWord("keyword")) {
        const start = this.next();
        const name = this.name("a keyword");
        const props = this.propBlock(`keyword ${name.value}`);
        keywords.push({
          kind: "keywordDecl", name: name.value, properties: props, pos: start.pos,
          span: { start: start.start, end: this.lastEnd },
        });
      } else if (this.isWord("section")) {
        const start = this.next();
        // Section names may be keywords (task, existing); the validator checks them
        const name = this.expect("IDENT", "as the name of a section");
        const props = this.propBlock(`section ${name.value}`);
        sections.push({
          kind: "sectionDecl", name: name.value, properties: props, pos: start.pos,
          span: { start: start.start, end: this.lastEnd },
        });
      } else {
        properties.push(this.property());
      }
    });
    // The reference implementation reports an unclosed settings block at the keyword.
    this.fixUnclosedPosition(open, kw);
    return {
      kind: "settings", properties, keywords, sections, pos: kw.pos,
      span: { start: kw.start, end: this.lastEnd }, bodySpan,
    };
  }

  /** The 'settings' block reports an unclosed brace at the keyword, not at the '{'. */
  private fixUnclosedPosition(open: Token, kw: Token): void {
    const last = this.errors[this.errors.length - 1];
    if (last && last.span?.start === open.start && last.message.startsWith("'}' missing: settings")) {
      this.errors[this.errors.length - 1] = { ...last, pos: kw.pos, span: { start: kw.start, end: kw.end } };
    }
  }

  private propBlock(what: string): Property[] {
    const open = this.expect("LBRACE", `after '${what}'`);
    const props: Property[] = [];
    this.block(open, `'}' missing: block '${what}' is not closed`, () => {
      props.push(this.property());
    });
    return props;
  }

  private task(): Task {
    const kw = this.next();
    const name = this.name("a task");
    const open = this.expect("LBRACE", `after 'task ${name.value}'`);
    const properties: Property[] = [];
    const components: Component[] = [];
    const bodySpan = this.block(open, `'}' missing: task '${name.value}' is not closed`, () => {
      if (this.isWord("component")) {
        components.push(this.component(false));
      } else if (this.isWord("task")) {
        this.fail("Tasks cannot be nested", this.cur.pos);
      } else if (this.isWord("existing") || this.isWord("communicates")) {
        this.onlyTopLevel("a task");
      } else {
        properties.push(this.property());
      }
    });
    return {
      kind: "task", name: name.value, properties, components, pos: kw.pos,
      nameSpan: { start: name.start, end: name.end },
      span: { start: kw.start, end: this.lastEnd }, bodySpan, implicit: false,
    };
  }

  private component(existing: boolean): Component {
    const word = existing ? "existing" : "component";
    const kw = this.next();
    const name = this.name(existing ? "an existing block" : "a component");
    const open = this.expect("LBRACE", `after '${word} ${name.value}'`);
    const properties: Property[] = [];
    const children: Component[] = [];
    const bodySpan = this.block(open, `'}' missing: ${word} '${name.value}' is not closed`, () => {
      if (this.isWord("component")) {
        children.push(this.component(existing));
      } else if (this.isWord("task")) {
        this.fail(
          "A task cannot appear inside a component (tasks only at the top level)",
          this.cur.pos,
        );
      } else if (this.isWord("existing") || this.isWord("communicates")) {
        this.onlyTopLevel(existing ? "an existing block" : "a component");
      } else {
        properties.push(this.property());
      }
    });
    return {
      kind: "component", name: name.value, properties, children, pos: kw.pos,
      nameSpan: { start: name.start, end: name.end },
      span: { start: kw.start, end: this.lastEnd }, bodySpan, existing,
      parent: undefined, task: undefined,
    };
  }

  private relation(): Relation {
    const kw = this.next();
    const source = this.endpoint("after 'communicates'");
    this.expect("ARROW", `after 'communicates ${dotted(source)}'`);
    const target = this.endpoint("after '->'");
    if (!this.isWord("via")) {
      this.fail(
        `'via' expected after '${dotted(source)} -> ${dotted(target)}' (kind of connection, ` +
          `e.g. via HTTP), found: ${describe(this.cur)}`,
        this.cur.pos,
      );
    }
    this.next();
    const tok = this.cur;
    let via: StringValue | PathValue;
    if (tok.kind === "STRING") {
      this.next();
      via = { kind: "string", value: tok.value, pos: tok.pos, span: { start: tok.start, end: tok.end } };
    } else if (tok.kind === "IDENT" && !RESERVED.has(tok.value)) {
      via = this.path();
    } else {
      this.fail(
        `Kind of connection expected after 'via' (name or string), found: ${describe(tok)}`,
        tok.pos,
      );
    }
    let properties: Property[] = [];
    let bodySpan: Span | undefined;
    if (this.cur.kind === "LBRACE") {
      const what = `communicates ${dotted(source)} -> ${dotted(target)}`;
      const open = this.next();
      properties = [];
      bodySpan = this.block(open, `'}' missing: block '${what}' is not closed`, () => {
        properties.push(this.property());
      });
    }
    return {
      kind: "relation", source, target, via, properties, pos: kw.pos,
      span: { start: kw.start, end: this.lastEnd }, bodySpan,
    };
  }

  private endpoint(context: string): PathValue {
    const tok = this.cur;
    if (tok.kind !== "IDENT" || RESERVED.has(tok.value)) {
      this.fail(`Component path expected ${context}, found: ${describe(tok)}`, tok.pos);
    }
    return this.path();
  }

  // ------------------------------------------------------------ properties & values
  private property(): Property {
    if (this.cur.kind !== "IDENT") {
      this.fail(`Property (name: value) expected, found: ${describe(this.cur)}`, this.cur.pos);
    }
    const tok = this.next();
    if (RESERVED.has(tok.value)) {
      this.fail(`'${tok.value}' is a keyword and cannot appear here`, tok.pos, tok);
    }
    if (this.kind() !== "COLON") {
      this.fail(
        `':' expected after property '${tok.value}', found: ${describe(this.cur)}`,
        this.cur.pos,
      );
    }
    this.next();
    const value = this.value();
    return {
      kind: "property", name: tok.value, value, pos: tok.pos,
      nameSpan: { start: tok.start, end: tok.end },
      span: { start: tok.start, end: value.span.end },
    };
  }

  private value(): Value {
    const tok = this.cur;
    const span = { start: tok.start, end: tok.end };
    if (tok.kind === "STRING") {
      this.next();
      return { kind: "string", value: tok.value, pos: tok.pos, span };
    }
    if (tok.kind === "NUMBER") {
      this.next();
      const isFloat = tok.value.includes(".");
      return { kind: "number", value: Number(tok.value), text: tok.value, isFloat, pos: tok.pos, span };
    }
    if (tok.kind === "IDENT") {
      if (tok.value === "true" || tok.value === "false") {
        this.next();
        return { kind: "bool", value: tok.value === "true", pos: tok.pos, span };
      }
      if (RESERVED.has(tok.value)) {
        this.fail(`'${tok.value}' is not a valid value`, tok.pos);
      }
      return this.path();
    }
    if (tok.kind === "LBRACK") return this.list();
    return this.fail(`Value expected, found: ${describe(tok)}`, tok.pos);
  }

  private path(): PathValue {
    const first = this.next();
    const parts = [first.value];
    while (this.cur.kind === "DOT") {
      this.next();
      parts.push(this.expect("IDENT", "after '.' in a path").value);
    }
    return { kind: "path", parts, pos: first.pos, span: { start: first.start, end: this.lastEnd } };
  }

  private list(): ListValue {
    const open = this.next();
    const items: Value[] = [];
    while (this.cur.kind !== "RBRACK") {
      if (this.cur.kind === "EOF") {
        this.fail("']' missing: list is not closed", open.pos, open);
      }
      items.push(this.value());
      if (this.cur.kind === "COMMA") {
        this.next();
      } else if (this.kind() !== "RBRACK") {
        this.fail(`',' or ']' expected in a list, found: ${describe(this.cur)}`, this.cur.pos);
      }
    }
    this.next();
    return { kind: "list", items, pos: open.pos, span: { start: open.start, end: this.lastEnd } };
  }
}

/**
 * Parses PromptLang source. Never throws: syntax errors are returned in `errors`, together
 * with a partial document. The source is normalized first (LF line endings, no BOM); all
 * spans refer to `document.source`.
 */
export function parse(source: string): ParseResult {
  const text = normalizeSource(source);
  const lexed = tokenize(text);
  const parser = new Parser(lexed.tokens);
  const document = parser.parseDocument(text, lexed.comments);
  linkParents(document);
  return { document, errors: [...lexed.errors, ...parser.errors] };
}
