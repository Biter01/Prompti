/**
 * PromptLang core: planning language from which agent prompts are generated.
 *
 * Pipeline: source -> lexer -> parser (AST) -> validator -> generator
 *
 * The `.plang` text is the only state. Everything else (AST, program, prompts) is derived from
 * it and rebuilt after every change.
 */
export const VERSION = "0.1.0";

export * from "./ast.js";
export * from "./diagnostics.js";
export { generate, PromptBuilder, renderMd, renderTxt, safeFilename, valueStrings } from "./generator.js";
export type { Block, Field, FieldList, Heading, Metadata, OutputFile, Paragraph, RelationItem } from "./generator.js";
export { normalizeSource, tokenize } from "./lexer.js";
export type { LexResult, Token, TokenKind } from "./lexer.js";
export { parse } from "./parser.js";
export type { ParseResult } from "./parser.js";
export { Program, validate } from "./validator.js";
export type { Resolved, ResolvedRelation } from "./validator.js";
export * as spec from "./spec.js";
export {
  addComponent, addKeyword, addRelation, addTask, allComponents, applyEdits, EditError, fieldValue, formatValue, indentUnit,
  isIdentifier, moveComponent, moveTask, path, remove, rename, setField, str, updateRelation,
} from "./edits.js";
export type {
  AddComponentOptions, AddRelationInput, FieldInput, FieldValue, KeywordInput, NodeRef, ParentRef, RelationChange,
  RemoveOptions, TextEdit,
} from "./edits.js";
export type { Config, KeywordDef, Language, OutputFormat, SectionName } from "./spec.js";
export { analyze, compileSource } from "./analyze.js";
export type { Analysis } from "./analyze.js";
export * from "./project.js";
