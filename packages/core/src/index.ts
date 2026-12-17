/**
 * PromptLang core: planning language from which agent prompts are generated.
 *
 * Pipeline: source -> lexer -> parser (AST) -> validator -> generator
 *
 * The `.plang` text is the only state. Everything else (AST, program, prompts) is derived from
 * it and rebuilt after every change.
 */
import type { Document } from "./ast.js";
import { CompileError } from "./diagnostics.js";
import type { Diagnostic } from "./diagnostics.js";
import { generate } from "./generator.js";
import type { OutputFile } from "./generator.js";
import { parse } from "./parser.js";
import { validate } from "./validator.js";
import type { Program } from "./validator.js";

export const VERSION = "0.1.0";

export * from "./ast.js";
export * from "./diagnostics.js";
export { generate, PromptBuilder, renderMd, renderTxt, safeFilename } from "./generator.js";
export type { Block, Field, FieldList, Heading, Metadata, OutputFile, Paragraph, RelationItem } from "./generator.js";
export { normalizeSource, tokenize } from "./lexer.js";
export type { LexResult, Token, TokenKind } from "./lexer.js";
export { parse } from "./parser.js";
export type { ParseResult } from "./parser.js";
export { Program, validate } from "./validator.js";
export type { Resolved, ResolvedRelation } from "./validator.js";
export * as spec from "./spec.js";
export {
  addComponent, addKeyword, addRelation, addTask, applyEdits, EditError, fieldValue, formatValue, indentUnit,
  isIdentifier, moveComponent, moveTask, path, remove, rename, setField, str,
} from "./edits.js";
export type {
  AddComponentOptions, AddRelationInput, FieldInput, FieldValue, KeywordInput, NodeRef, ParentRef, RemoveOptions,
  TextEdit,
} from "./edits.js";
export type { Config, KeywordDef, Language, OutputFormat, SectionName } from "./spec.js";

/** Everything known about a source text after one pass through the pipeline. */
export interface Analysis {
  readonly document: Document;
  /** Syntax errors first; validation only runs when there are none. */
  readonly diagnostics: Diagnostic[];
  /** Set when the source has no errors. */
  readonly program: Program | undefined;
  /** Generated prompts, empty when there are errors. */
  readonly files: OutputFile[];
  readonly ok: boolean;
}

/**
 * Runs the whole pipeline and never throws. `name` is the spec name used when the settings
 * do not set one (usually the file name without extension).
 */
export function analyze(source: string, name = "prompt"): Analysis {
  const parsed = parse(source);
  if (parsed.errors.length > 0) {
    return { document: parsed.document, diagnostics: parsed.errors, program: undefined, files: [], ok: false };
  }
  const [program, diagnostics] = validate(parsed.document, name);
  const files = program === undefined ? [] : generate(program);
  return { document: parsed.document, diagnostics, program, files, ok: program !== undefined };
}

/**
 * Compiles source to prompt files. Throws `CompileError` on syntax or validation errors;
 * warnings are returned.
 */
export function compileSource(source: string, name = "prompt"): { files: OutputFile[]; diagnostics: Diagnostic[] } {
  const result = analyze(source, name);
  if (!result.ok) throw new CompileError(result.diagnostics);
  return { files: result.files, diagnostics: result.diagnostics };
}
