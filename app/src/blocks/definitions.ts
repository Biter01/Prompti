/**
 * Block types of the editor. They look like Scratch blocks (zelos renderer): tasks and
 * components are C-shaped blocks with a mouth for fields and one for sub-components.
 */
import { FieldMultilineInput, registerFieldMultilineInput } from "@blockly/field-multilineinput";
import * as Blockly from "blockly/core";

export const COLOURS = {
  settings: "#5B67A5",
  keyword: "#7E57C2",
  task: "#FFAB19",
  component: "#4C97FF",
  existing: "#8F96A8",
  relation: "#59C059",
  field: "#9966FF",
  ref: "#2BA4C9",
  free: "#FF6680",
} as const;

/** Nesting levels that get their own shade; deeper components share the darkest one. */
export const COMPONENT_SHADES = 5;
const DEEPEST = "#0B2A66";

/**
 * Colour of a component block: the deeper it is nested (counted in components around it),
 * the darker its blue, so the levels of a refinement stand out.
 */
export function componentColour(depth: number): string {
  const level = Math.max(0, Math.min(Math.floor(depth), COMPONENT_SHADES - 1));
  const t = level * 0.2;
  const channel = (i: number) => {
    const from = parseInt(COLOURS.component.slice(1 + 2 * i, 3 + 2 * i), 16);
    const to = parseInt(DEEPEST.slice(1 + 2 * i, 3 + 2 * i), 16);
    return Math.round(from + (to - from) * t).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/** Number of component blocks around a block. */
export function componentDepth(block: Blockly.Block): number {
  let depth = 0;
  for (let p = block.getSurroundParent(); p !== null; p = p.getSurroundParent()) if (p.type === "pl_component") depth++;
  return depth;
}

/** Gives every component block the shade of its nesting level. */
export function shadeComponents(workspace: Blockly.Workspace): void {
  for (const block of workspace.getBlocksByType("pl_component", false)) {
    const colour = componentColour(componentDepth(block));
    if (block.getColour().toLowerCase() !== colour) block.setColour(colour);
  }
}

/** Options of the reference dropdowns; updated before every render. */
export const dropdownOptions = {
  references: [] as string[],
  components: [] as string[],
};

const options = (values: readonly string[]): Blockly.MenuOption[] =>
  values.length === 0 ? [["–", ""]] : values.map((v) => [v, v]);

/** Values the dropdown does not offer (e.g. a reference that does not exist) are kept. */
class FreeDropdown extends Blockly.FieldDropdown {
  protected override doClassValidation_(value?: string): string | null {
    return typeof value === "string" ? value : null;
  }
}

/** `appendField` is typed for fields of `string | undefined`; dropdowns hold strings. */
const dropdown = (values: () => readonly string[]): Blockly.Field =>
  new FreeDropdown(() => options(values())) as unknown as Blockly.Field;

let registered = false;

export function registerBlocks(): void {
  if (registered) return;
  registered = true;
  registerFieldMultilineInput();
  FieldMultilineInput.enterCommits = false;

  const name = (_block: Blockly.Block, value: string) => new Blockly.FieldTextInput(value);

  Blockly.Blocks["pl_settings"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField("settings");
      this.appendStatementInput("FIELDS").setCheck("Setting");
      this.appendDummyInput().appendField("keywords");
      this.appendStatementInput("KEYWORDS").setCheck("Keyword");
      this.setColour(COLOURS.settings);
      this.setTooltip("Project settings and the keywords you declared");
    },
  };

  Blockly.Blocks["pl_setting"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField(new Blockly.FieldLabelSerializable(""), "KEY").appendField(new Blockly.FieldTextInput(""), "VALUE");
      this.setPreviousStatement(true, "Setting");
      this.setNextStatement(true, "Setting");
      this.setColour(COLOURS.settings);
    },
  };

  Blockly.Blocks["pl_keyword"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField("keyword").appendField(name(this, "keyword"), "NAME");
      this.appendDummyInput().appendField("label").appendField(new Blockly.FieldTextInput(""), "LABEL");
      this.appendDummyInput()
        .appendField("inherit")
        .appendField(new Blockly.FieldCheckbox(false), "INHERIT")
        .appendField("required")
        .appendField(new Blockly.FieldCheckbox(false), "REQUIRED");
      this.appendDummyInput().appendField("hint").appendField(new Blockly.FieldTextInput(""), "HINT");
      this.setPreviousStatement(true, "Keyword");
      this.setNextStatement(true, "Keyword");
      this.setColour(COLOURS.keyword);
      this.setTooltip("A field of your own; it becomes available for every component");
    },
  };

  Blockly.Blocks["pl_task"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField("task").appendField(name(this, "task"), "NAME");
      this.appendStatementInput("FIELDS").setCheck("Field");
      this.appendDummyInput().appendField("components");
      this.appendStatementInput("COMPONENTS").setCheck("Component");
      this.setColour(COLOURS.task);
      this.setTooltip("A task becomes one prompt for a coding agent");
    },
  };

  const componentLike = (kind: "component" | "existing") => ({
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField(kind).appendField(name(this, "Component"), "NAME");
      this.appendStatementInput("FIELDS").setCheck("Field");
      this.appendStatementInput("CHILDREN").setCheck("Component");
      if (kind === "component") {
        this.setPreviousStatement(true, "Component");
        this.setNextStatement(true, "Component");
      }
      this.setColour(kind === "component" ? COLOURS.component : COLOURS.existing);
      this.setTooltip(kind === "component" ? "A part of the application; refine it with sub-components" : "Code that already exists");
    },
  });
  Blockly.Blocks["pl_component"] = componentLike("component");
  Blockly.Blocks["pl_existing"] = componentLike("existing");

  Blockly.Blocks["pl_relation"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput()
        .appendField("communicates")
        .appendField(dropdown(() => dropdownOptions.components), "SOURCE")
        .appendField("→")
        .appendField(dropdown(() => dropdownOptions.components), "TARGET")
        .appendField("via")
        .appendField(new Blockly.FieldTextInput("HTTP"), "VIA");
      this.appendStatementInput("FIELDS").setCheck("Field");
      this.setColour(COLOURS.relation);
      this.setTooltip("Who talks to whom, and how");
    },
  };

  Blockly.Blocks["pl_field"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput()
        .appendField(new Blockly.FieldLabelSerializable(""), "LABEL")
        .appendField(new FieldMultilineInput("", undefined, { maxLines: 12 }), "VALUE");
      this.setPreviousStatement(true, "Field");
      this.setNextStatement(true, "Field");
      this.setColour(COLOURS.field);
    },
  };

  Blockly.Blocks["pl_ref"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput()
        .appendField(new Blockly.FieldLabelSerializable(""), "LABEL")
        .appendField(dropdown(() => dropdownOptions.references), "REF");
      this.setPreviousStatement(true, "Field");
      this.setNextStatement(true, "Field");
      this.setColour(COLOURS.ref);
    },
  };

  Blockly.Blocks["pl_free"] = {
    init(this: Blockly.Block) {
      this.appendDummyInput()
        .appendField(new Blockly.FieldTextInput("field"), "KEY")
        .appendField(":")
        .appendField(new FieldMultilineInput("", undefined, { maxLines: 12 }), "VALUE");
      this.setPreviousStatement(true, "Field");
      this.setNextStatement(true, "Field");
      this.setColour(COLOURS.free);
      this.setTooltip("A field that is not a keyword; it appears in the prompt as written");
    },
  };
}
