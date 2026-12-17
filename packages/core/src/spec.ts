/**
 * Fixed meaning of the language: built-in keywords, settings and texts.
 *
 * Everything the generator prints as fixed text is defined here. This keeps the output
 * deterministic and adjustable in a controlled way through `settings`.
 */
import type { Position } from "./diagnostics.js";

export const LANGUAGES = ["de", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const OUTPUT_FORMATS = ["md", "txt"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface KeywordDef {
  name: string;
  label: string;
  inherit: boolean;
  required: boolean;
  hint: string;
  builtin: boolean;
  declPos: Position | undefined;
}

/** name -> [inherit, required] */
export const BUILTIN_KEYWORDS: ReadonlyArray<readonly [string, boolean, boolean]> = [
  ["desc", false, true],
  ["context", true, false],
  ["logic", false, false],
  ["done", false, false],
  ["needs", false, false],
  ["files", false, false],
];

export const BUILTIN_KEYWORD_NAMES: ReadonlySet<string> = new Set(BUILTIN_KEYWORDS.map(([n]) => n));

/**
 * Order in which the fields of a component are printed
 * (desc is in the heading, context in the constraints section).
 */
export const FIELD_ORDER = ["files", "logic", "done", "needs"] as const;

export const BUILTIN_LABELS: Record<Language, Record<string, string>> = {
  de: {
    desc: "Beschreibung",
    context: "Rahmenbedingungen",
    logic: "Verhalten",
    done: "Fertig, wenn",
    needs: "Benötigt",
    files: "Dateien",
  },
  en: {
    desc: "Description",
    context: "Constraints",
    logic: "Behaviour",
    done: "Done when",
    needs: "Requires",
    files: "Files",
  },
};

/** Sections of a generated prompt, in this order. */
export const SECTION_ORDER = [
  "task", "context", "implement", "interfaces", "existing", "connections", "glossary", "rules",
] as const;
export type SectionName = (typeof SECTION_ORDER)[number];

export const SECTION_TITLES: Record<Language, Record<SectionName, string>> = {
  de: {
    task: "Aufgabe",
    context: "Rahmenbedingungen",
    implement: "Umzusetzen",
    interfaces: "Schnittstellen (nicht ändern)",
    existing: "Bestehender Code (nicht ändern)",
    connections: "Verbindungen",
    glossary: "Feldbedeutungen",
    rules: "Regeln",
  },
  en: {
    task: "Task",
    context: "Constraints",
    implement: "To implement",
    interfaces: "Interfaces (do not change)",
    existing: "Existing code (do not change)",
    connections: "Connections",
    glossary: "Field meanings",
    rules: "Rules",
  },
};

/**
 * The placeholders {implement}, {interfaces}, {existing}, {changed} and {done} are replaced by
 * the current titles and labels, so that the rules match renamed sections.
 */
export const RULES_TEXT: Record<Language, string> = {
  de:
    "- Ändere nur die Komponenten unter „{implement}“.\n" +
    "- Die Komponenten unter „{interfaces}“ sind festgelegt. Wenn sie nicht passen, " +
    "melde das Problem, statt sie zu ändern.\n" +
    "- Komponenten mit „{changed}“ gibt es schon: Passe den vorhandenen Code an, statt ihn neu " +
    "zu schreiben.\n" +
    "- Der Code unter „{existing}“ existiert bereits. Nutze ihn, statt ihn nachzubauen, " +
    "und ändere ihn nicht.\n" +
    "- Die Aufgabe ist erst erledigt, wenn alle „{done}“-Kriterien erfüllt sind.",
  en:
    '- Only change the components listed under "{implement}".\n' +
    '- The components under "{interfaces}" are fixed. If they do not fit, ' +
    "report the problem instead of changing them.\n" +
    '- Components marked "{changed}" already exist: adapt the existing code instead of ' +
    "rewriting it.\n" +
    '- The code under "{existing}" already exists. Use it instead of rebuilding it, ' +
    "and do not change it.\n" +
    '- The task is only complete when all "{done}" criteria are met.',
};

export const ORIGIN_WORD: Record<Language, string> = { de: "aus", en: "from" };
export const TASK_WORD: Record<Language, string> = { de: "Aufgabe", en: "task" };
export const VIA_WORD: Record<Language, string> = { de: "über", en: "via" };
export const CHANGED_MARK: Record<Language, string> = { de: "bestehend, anpassen", en: "existing, adapt" };
export const BOOL_WORDS: Record<Language, readonly [string, string]> = {
  de: ["ja", "nein"],
  en: ["yes", "no"],
};

/** Kinds of values a setting accepts. */
export type ValueKind = "string" | "ident" | "bool" | "string_or_ident";

/** Settings: name -> [kind, allowed values or undefined] */
export const SETTINGS_SCHEMA: Record<string, readonly [ValueKind, readonly string[] | undefined]> = {
  name: ["string_or_ident", undefined],
  model: ["string", undefined],
  output: ["ident", OUTPUT_FORMATS],
  output_dir: ["string", undefined],
  output_language: ["ident", LANGUAGES],
  strict: ["bool", undefined],
  numbering: ["bool", undefined],
};

export const SETTINGS_NAMES: readonly string[] = Object.keys(SETTINGS_SCHEMA);

export interface SettingsValues {
  name: string | undefined;
  model: string | undefined;
  output: OutputFormat;
  output_dir: string;
  output_language: Language;
  strict: boolean;
  numbering: boolean;
}

export const SETTINGS_DEFAULTS: SettingsValues = {
  name: undefined,
  model: undefined,
  output: "md",
  output_dir: "prompts",
  output_language: "de",
  strict: false,
  numbering: true,
};

/** Settings a single task may override. */
export const TASK_OVERRIDES: readonly string[] = ["model"];
/** Keywords allowed in a task in addition to the inheritable ones. */
export const TASK_KEYWORDS: readonly string[] = ["desc", "needs", "files"];
/** Only in tasks: existing code the task may change. */
export const TASK_ONLY: readonly string[] = ["changes"];
/** Built-in keywords that are not allowed in communicates blocks. */
export const RELATION_FORBIDDEN: readonly string[] = ["done", "needs", "files"];
/** Built-in keywords that are not allowed in existing blocks. */
export const EXISTING_FORBIDDEN: readonly string[] = ["done"];

export const KEYWORD_DECL_PROPS: Record<string, "string" | "bool"> = {
  label: "string",
  inherit: "bool",
  required: "bool",
  hint: "string",
};
export const BUILTIN_OVERRIDABLE: readonly string[] = ["label", "hint"];
export const SECTION_DECL_PROPS: Record<string, "string"> = { title: "string", text: "string" };

export interface Config {
  name: string;
  model: string | undefined;
  output: OutputFormat;
  outputDir: string;
  language: Language;
  strict: boolean;
  numbering: boolean;
  /** Built-in and custom keywords, in declaration order. */
  keywords: Map<string, KeywordDef>;
  sectionTitles: Record<SectionName, string>;
  /** Optional introduction text per section. */
  sectionTexts: Record<SectionName, string>;
}

export function customKeywords(config: Config): KeywordDef[] {
  return [...config.keywords.values()].filter((k) => !k.builtin);
}
