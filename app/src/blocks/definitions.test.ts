import * as Blockly from "blockly/core";
import { describe, expect, it } from "vitest";
import { COLOURS, COMPONENT_SHADES, componentColour, componentDepth, registerBlocks, shadeComponents } from "./definitions";

const brightness = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);

describe("component colours", () => {
  it("starts with the component blue and gets darker with every level", () => {
    expect(componentColour(0)).toBe(COLOURS.component.toLowerCase());
    for (let depth = 1; depth < COMPONENT_SHADES; depth++) {
      expect(brightness(componentColour(depth))).toBeLessThan(brightness(componentColour(depth - 1)));
    }
  });

  it("keeps the darkest shade for deeper levels", () => {
    expect(componentColour(COMPONENT_SHADES + 3)).toBe(componentColour(COMPONENT_SHADES - 1));
    expect(componentColour(-1)).toBe(componentColour(0));
  });

  it("shades component blocks by the components around them", () => {
    registerBlocks();
    const workspace = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          blocks: [
            {
              type: "pl_task",
              id: "task",
              fields: { NAME: "t" },
              inputs: {
                COMPONENTS: {
                  block: {
                    type: "pl_component",
                    id: "a",
                    fields: { NAME: "A" },
                    inputs: {
                      CHILDREN: {
                        block: {
                          type: "pl_component",
                          id: "b",
                          fields: { NAME: "B" },
                          inputs: { CHILDREN: { block: { type: "pl_component", id: "c", fields: { NAME: "C" } } } },
                          next: { block: { type: "pl_component", id: "b2", fields: { NAME: "B2" } } },
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      workspace,
    );
    const depth = (id: string) => componentDepth(workspace.getBlockById(id) as Blockly.Block);
    expect([depth("a"), depth("b"), depth("b2"), depth("c")]).toEqual([0, 1, 1, 2]);
    shadeComponents(workspace);
    const colour = (id: string) => workspace.getBlockById(id)?.getColour().toLowerCase();
    expect([colour("a"), colour("b"), colour("b2"), colour("c")]).toEqual([componentColour(0), componentColour(1), componentColour(1), componentColour(2)]);
    workspace.dispose();
  });
});
