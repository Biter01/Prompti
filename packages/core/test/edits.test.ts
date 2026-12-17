import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addComponent, addKeyword, addRelation, addTask, EditError, fieldValue, formatValue, isIdentifier,
  moveComponent, moveTask, path, remove, rename, setField, str, updateRelation,
} from "../src/edits.js";
import { analyze, componentPath, parse, walk } from "../src/index.js";

const BASE = `task backend {
    desc: "API"

    component Api {
        desc: "REST API"

        component Login {
            desc: "Login endpoint"
        }
    }
}

task frontend {
    needs: backend

    // the visible part
    component Ui {
        desc: "Web UI"
        needs: [Api.Login, Api]
    }
}

communicates Ui -> Api.Login via HTTP
`;

describe("addComponent", () => {
  it("adds a component at the end of a parent, separated by a blank line", () => {
    const out = addComponent(BASE, { kind: "component", path: "Api" }, "Logout", {
      fields: [{ name: "desc", value: str("Logout endpoint") }],
    });
    expect(out).toContain(`        component Login {
            desc: "Login endpoint"
        }

        component Logout {
            desc: "Logout endpoint"
        }
    }`);
    expect(analyze(out).ok).toBe(true);
  });

  it("adds at an index, before the comments of the next sibling", () => {
    const out = addComponent(BASE, { kind: "task", name: "frontend" }, "Theme", {
      index: 0,
      fields: [{ name: "desc", value: str("Colors") }],
    });
    expect(out).toContain(`    needs: backend

    component Theme {
        desc: "Colors"
    }

    // the visible part
    component Ui {`);
  });

  it("opens a block written on one line", () => {
    const out = addComponent("component A {}\n", { kind: "component", path: "A" }, "B");
    expect(out).toBe("component A {\n    component B {\n    }\n}\n");
  });

  it("adds top-level components in the mode without tasks", () => {
    const out = addComponent("component A {\n    desc: \"a\"\n}\n", { kind: "root" }, "B");
    expect(out).toBe('component A {\n    desc: "a"\n}\n\ncomponent B {\n}\n');
  });

  it("adds an existing block before the connections", () => {
    const out = addComponent(BASE, { kind: "existing" }, "Db", { fields: [{ name: "desc", value: str("Postgres") }] });
    expect(out).toContain('}\n\nexisting Db {\n    desc: "Postgres"\n}\n\ncommunicates Ui');
  });

  it("rejects duplicates and bad names", () => {
    expect(() => addComponent(BASE, { kind: "component", path: "Api" }, "Login")).toThrow(EditError);
    expect(() => addComponent(BASE, { kind: "task", name: "frontend" }, "two words")).toThrow(EditError);
    expect(() => addComponent(BASE, { kind: "task", name: "nope" }, "X")).toThrow(/does not exist/);
  });
});

describe("addTask, addRelation, addKeyword", () => {
  it("adds a task after the last task", () => {
    const out = addTask(BASE, "deploy", { fields: [{ name: "desc", value: str("Ship") }] });
    expect(out).toContain('    }\n}\n\ntask deploy {\n    desc: "Ship"\n}\n\ncommunicates');
  });

  it("adds the first task to an empty file", () => {
    expect(addTask("", "a")).toBe("task a {\n}\n");
  });

  it("adds a connection at the end and quotes non-identifiers", () => {
    const out = addRelation(BASE, { source: "Api", target: "Ui", via: "Server Sent Events" });
    expect(out.endsWith('communicates Ui -> Api.Login via HTTP\n\ncommunicates Api -> Ui via "Server Sent Events"\n')).toBe(true);
  });

  it("creates the settings block for a keyword", () => {
    const out = addKeyword(BASE, { name: "risk", label: "Risk", inherit: true });
    expect(out.startsWith('settings {\n    keyword risk {\n        label: "Risk"\n        inherit: true\n    }\n}\n\ntask backend')).toBe(true);
    expect(parse(out).errors).toEqual([]);
  });
});

describe("updateRelation", () => {
  it("changes end points and the kind of connection", () => {
    const out = updateRelation(BASE, 0, { source: "Api", target: "Ui", via: "Web Socket" });
    expect(out).toContain('communicates Api -> Ui via "Web Socket"');
    expect(updateRelation(out, 0, { via: "WS" })).toContain("communicates Api -> Ui via WS");
    expect(() => updateRelation(BASE, 0, { via: " " })).toThrow(EditError);
    expect(() => updateRelation(BASE, 3, { via: "x" })).toThrow(/does not exist/);
  });
});

describe("rename", () => {
  it("renames a component and every reference below it", () => {
    const out = rename(BASE, { kind: "component", path: "Api" }, "Service");
    expect(out).toContain("component Service {");
    expect(out).toContain("needs: [Service.Login, Service]");
    expect(out).toContain("communicates Ui -> Service.Login via HTTP");
    expect(analyze(out).ok).toBe(true);
  });

  it("renames a task and the needs that name it", () => {
    const out = rename(BASE, { kind: "task", name: "backend" }, "server");
    expect(out).toContain("task server {");
    expect(out).toContain("needs: server");
    expect(analyze(out).ok).toBe(true);
  });

  it("renames a custom keyword and its uses", () => {
    const src = 'settings {\n    keyword risk {\n        inherit: true\n    }\n}\n\ncomponent A {\n    desc: "a"\n    risk: "high"\n}\n';
    const out = rename(src, { kind: "keyword", name: "risk" }, "danger");
    expect(out).toContain("keyword danger {");
    expect(out).toContain('danger: "high"');
    expect(analyze(out).ok).toBe(true);
  });

  it("refuses a name that is taken", () => {
    expect(() => rename(BASE, { kind: "component", path: "Ui" }, "Api")).toThrow(/already exists/);
  });
});

describe("setField", () => {
  it("replaces a value in place", () => {
    const out = setField(BASE, { kind: "component", path: "Ui" }, "desc", str('Web "UI"'));
    expect(out).toContain('desc: "Web \\"UI\\""');
    expect(analyze(out).files[1]?.content).toContain('Web "UI"');
  });

  it("adds a new property after the last one", () => {
    const out = setField(BASE, { kind: "component", path: "Api.Login" }, "done", fieldValue("done", ["200 on success", "401 otherwise"]));
    expect(out).toContain('            desc: "Login endpoint"\n            done: ["200 on success", "401 otherwise"]\n');
  });

  it("adds the first property of a component before its children", () => {
    const src = "task t {\n    component A {\n        component B {\n            desc: \"b\"\n        }\n    }\n}\n";
    const out = setField(src, { kind: "component", path: "A" }, "desc", str("a"));
    expect(out).toBe('task t {\n    component A {\n        desc: "a"\n\n        component B {\n            desc: "b"\n        }\n    }\n}\n');
  });

  it("writes multi-line text as an indented block that reads back exactly", () => {
    const text = "First line\n  indented\n\nlast";
    const out = setField(BASE, { kind: "component", path: "Ui" }, "logic", str(text));
    expect(out).toContain('        logic: """\n            First line\n              indented\n\n            last\n            """\n');
    const ui = [...walk(parse(out).document.tasks[1]!.components[0]!)][0]!;
    const logic = ui.properties.find((p) => p.name === "logic");
    expect(logic?.value.kind === "string" && logic.value.value).toBe(text);
  });

  it("removes a property", () => {
    const out = setField(BASE, { kind: "task", name: "frontend" }, "needs", undefined);
    expect(out).toContain("task frontend {\n    // the visible part");
  });

  it("gives a connection without block a body", () => {
    const out = setField(BASE, { kind: "relation", index: 0 }, "desc", str("Login request"));
    expect(out.endsWith('communicates Ui -> Api.Login via HTTP {\n    desc: "Login request"\n}\n')).toBe(true);
  });

  it("formats values", () => {
    expect(formatValue(path("Api.Login"))).toBe("Api.Login");
    expect(formatValue({ kind: "list", items: [str("a"), { kind: "bool", value: false }, { kind: "number", value: 2.5 }] })).toBe('["a", false, 2.5]');
    expect(() => formatValue(path("Api.task"))).toThrow(EditError);
    expect(isIdentifier("Überblick_2")).toBe(true);
    expect(isIdentifier("2fast")).toBe(false);
  });
});

describe("remove", () => {
  it("removes a component with the references to it", () => {
    const out = remove(BASE, { kind: "component", path: "Api.Login" });
    expect(out).not.toContain("component Login");
    expect(out).toContain("needs: [Api]");
    expect(out).not.toContain("communicates");
    expect(out).toContain('        desc: "REST API"\n    }\n}');
    expect(analyze(out).ok).toBe(true);
  });

  it("removes the comments that belong to a component", () => {
    const out = remove(BASE, { kind: "component", path: "Ui" }, { references: false });
    expect(out).not.toContain("the visible part");
    expect(out).toContain("task frontend {\n    needs: backend\n}");
  });

  it("removes a task and the needs on it", () => {
    const out = remove(BASE, { kind: "task", name: "backend" });
    expect(out.startsWith("task frontend {\n    // the visible part")).toBe(true);
    expect(out).not.toContain("communicates");
    expect(out).not.toContain("Api.Login, Api");
  });
});

describe("moveComponent and moveTask", () => {
  it("moves a component with its comments and updates references", () => {
    const out = moveComponent(BASE, "Ui", { kind: "component", path: "Api" });
    expect(out).toContain("        // the visible part\n        component Ui {\n            desc: \"Web UI\"");
    expect(out).toContain("communicates Api.Ui -> Api.Login via HTTP");
    expect(parse(out).errors).toEqual([]);
  });

  it("reorders within the same parent", () => {
    const src = "task t {\n    component A {\n    }\n\n    component B {\n    }\n}\n";
    expect(moveComponent(src, "B", { kind: "task", name: "t" }, 0)).toBe(
      "task t {\n    component B {\n    }\n\n    component A {\n    }\n}\n",
    );
    expect(moveComponent(src, "A", { kind: "task", name: "t" }, 2)).toBe(
      "task t {\n    component B {\n    }\n\n    component A {\n    }\n}\n",
    );
  });

  it("turns a component into an existing block and back", () => {
    const out = moveComponent(BASE, "Api.Login", { kind: "existing" });
    expect(out).toContain("existing Login {");
    expect(out).toContain("needs: [Login, Api]");
    const back = moveComponent(out, "Login", { kind: "component", path: "Api" });
    expect(back).toContain("        component Login {");
    expect(analyze(back).ok).toBe(true);
  });

  it("refuses to move a component into itself", () => {
    expect(() => moveComponent(BASE, "Api", { kind: "component", path: "Api.Login" })).toThrow(EditError);
  });

  it("moves a task", () => {
    const out = moveTask(BASE, "frontend", 0);
    expect(out.startsWith("task frontend {")).toBe(true);
    expect(out).toContain("}\n\ntask backend {");
    expect(analyze(out).files.map((f) => f.name)).toEqual(["01-backend.md", "02-frontend.md"]);
  });
});

describe("invariants on all golden inputs", () => {
  const GOLDEN = join(import.meta.dirname, "../../../fixtures/golden");
  const valid = readdirSync(GOLDEN)
    .map((id) => readFileSync(join(GOLDEN, id, "input.plang"), "utf8"))
    .filter((src) => analyze(src).ok);

  it("has valid inputs to test", () => {
    expect(valid.length).toBeGreaterThan(20);
  });

  it("renaming any component keeps a valid spec valid and the prompts equivalent", () => {
    for (const src of valid) {
      const { document } = parse(src);
      const comps = [...document.tasks.flatMap((t) => t.components), ...document.components, ...document.existing]
        .flatMap((c) => [...walk(c)]);
      for (const c of comps) {
        const before = componentPath(c);
        const out = rename(src, { kind: "component", path: before }, `${c.name}Renamed`);
        const result = analyze(out);
        expect(result.ok, `${before}\n${out}`).toBe(true);
        expect(result.files.length).toBe(analyze(src).files.length);
      }
    }
  });

  it("removing any component keeps the syntax valid", () => {
    for (const src of valid) {
      const { document } = parse(src);
      const comps = [...document.tasks.flatMap((t) => t.components), ...document.components, ...document.existing]
        .flatMap((c) => [...walk(c)]);
      for (const c of comps) {
        const out = remove(src, { kind: "component", path: componentPath(c) });
        expect(parse(out).errors, out).toEqual([]);
      }
    }
  });

  it("setting a description on any component keeps a valid spec valid", () => {
    for (const src of valid) {
      const { document } = parse(src);
      const comps = [...document.tasks.flatMap((t) => t.components), ...document.components, ...document.existing]
        .flatMap((c) => [...walk(c)]);
      for (const c of comps) {
        const out = setField(src, { kind: "component", path: componentPath(c) }, "desc", str("New\ndescription"));
        expect(analyze(out).ok, out).toBe(true);
      }
    }
  });

  it("moving any component to the front of its parent keeps a valid spec valid", () => {
    for (const src of valid) {
      const { document } = parse(src);
      for (const task of document.tasks) {
        for (const c of task.components.flatMap((top) => [...walk(top)])) {
          const parent = c.parent
            ? ({ kind: "component", path: componentPath(c.parent) } as const)
            : ({ kind: "task", name: task.name } as const);
          const out = moveComponent(src, componentPath(c), parent, 0);
          expect(analyze(out).ok, out).toBe(true);
        }
      }
    }
  });
});
