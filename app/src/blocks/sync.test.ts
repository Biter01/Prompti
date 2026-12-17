import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, parse } from "@prompti/core";
import { describe, expect, it } from "vitest";
import type { BlockModel, MField, MNode } from "./model";
import { diagnosticsByBlock, modelFromDocument, referenceOptions } from "./model";
import { syncModel } from "./sync";

const SPEC = `settings {
    output: md

    keyword risk {
        label: "Risk"
        inherit: true
    }
}

task backend {
    desc: "API"

    component Api {
        desc: "REST API"
        done: "returns 200"

        component Login {
            desc: "Login endpoint"
        }
    }
}

task frontend {
    needs: backend

    component Ui {
        desc: "Web UI"
        needs: Api.Login
        risk: "high"
    }
}

communicates Ui -> Api.Login via HTTP
`;

const model = (src = SPEC): BlockModel => modelFromDocument(parse(src).document, analyze(src));

/** Returns a copy of the model with one node replaced (found by block id). */
function update(m: BlockModel, id: string, fn: (n: MNode) => MNode | undefined): BlockModel {
  const visit = (nodes: readonly MNode[]): MNode[] =>
    nodes.flatMap((n) => {
      const next = n.id === id ? fn(n) : n;
      return next === undefined ? [] : [{ ...next, children: visit(next.children) }];
    });
  return { ...m, nodes: visit(m.nodes) };
}

const setFieldValue = (n: MNode, key: string, value: string): MNode => ({
  ...n,
  fields: n.fields.map((f) => (f.key === key ? { ...f, value } : f)),
});

const newField = (key: string, kind: MField["kind"], value: string, lines = false): MField => ({
  id: `new-${key}-${value}`, origin: undefined, key, label: key, kind, value, lines,
});

const newNode = (kind: MNode["kind"], name: string, fields: MField[] = [], children: MNode[] = []): MNode => ({
  id: `new-${name}`, kind, origin: undefined, name, fields, children,
});

describe("syncModel", () => {
  it("changes nothing when nothing changed", () => {
    const result = syncModel(SPEC, model());
    expect(result.source).toBe(SPEC);
    expect(result.messages).toEqual([]);
  });

  it("writes a changed text field", () => {
    const m = update(model(), "component:Api", (n) => setFieldValue(n, "desc", "REST API v2"));
    expect(syncModel(SPEC, m).source).toContain('desc: "REST API v2"');
  });

  it("turns lines into a list", () => {
    const m = update(model(), "component:Api", (n) => setFieldValue(n, "done", "returns 200\nis documented"));
    expect(syncModel(SPEC, m).source).toContain('done: ["returns 200", "is documented"]');
  });

  it("collects reference blocks into one needs list", () => {
    const m = update(model(), "component:Ui", (n) => ({ ...n, fields: [...n.fields, newField("needs", "ref", "Api")] }));
    expect(syncModel(SPEC, m).source).toContain("needs: [Api.Login, Api]");
  });

  it("removes a field whose block was deleted", () => {
    const m = update(model(), "component:Ui", (n) => ({ ...n, fields: n.fields.filter((f) => f.key !== "risk") }));
    expect(syncModel(SPEC, m).source).not.toContain('risk: "high"');
  });

  it("renames a component and its references", () => {
    const m = update(model(), "component:Api", (n) => ({ ...n, name: "Service" }));
    const out = syncModel(SPEC, m);
    expect(out.source).toContain("component Service {");
    expect(out.source).toContain("needs: Service.Login");
    expect(out.source).toContain("communicates Ui -> Service.Login via HTTP");
    expect(out.renamed.get("component:Api")).toBe("component:Service");
  });

  it("moves a component into another task", () => {
    let login: MNode | undefined;
    let m = update(model(), "component:Api.Login", (n) => {
      login = n;
      return undefined;
    });
    m = update(m, "task:frontend", (n) => ({ ...n, children: [login as MNode, ...n.children] }));
    const out = syncModel(SPEC, m).source;
    expect(out).toMatch(/task frontend \{\n {4}needs: backend\n\n {4}component Login \{/);
    expect(out).toContain("needs: Login");
    expect(out).toContain("communicates Ui -> Login via HTTP");
    expect(analyze(out).ok).toBe(true);
  });

  it("reorders components", () => {
    const src = 'task t {\n    component A {\n        desc: "a"\n    }\n\n    component B {\n        desc: "b"\n    }\n}\n';
    const m = update(model(src), "task:t", (n) => ({ ...n, children: [...n.children].reverse() }));
    const out = syncModel(src, m).source;
    expect(out.indexOf("component B")).toBeLessThan(out.indexOf("component A"));
  });

  it("deletes a component with the references to it", () => {
    const m = update(model(), "component:Api.Login", () => undefined);
    const out = syncModel(SPEC, m).source;
    expect(out).not.toContain("Login");
    expect(out).not.toContain("communicates");
    expect(analyze(out).ok).toBe(true);
  });

  it("adds new components with unique names and their fields", () => {
    const comp = newNode("component", "Api", [newField("desc", "text", "Second API")], [newNode("component", "Part")]);
    const m = update(model(), "task:backend", (n) => ({ ...n, children: [...n.children, comp] }));
    const out = syncModel(SPEC, m).source;
    expect(out).toContain('component Api2 {\n        desc: "Second API"\n\n        component Part {\n        }\n    }');
  });

  it("adds a task, an existing block and a connection", () => {
    const m: BlockModel = {
      ...model(),
      nodes: [
        ...model().nodes,
        newNode("task", "deploy", [newField("desc", "text", "Ship it")], [newNode("component", "Pipeline", [newField("desc", "text", "CI")])]),
        newNode("existing", "Db", [newField("desc", "text", "Postgres")]),
        { ...newNode("relation", ""), source: "Api", target: "Db", via: "SQL" },
      ],
    };
    const out = syncModel(SPEC, m);
    expect(out.messages).toEqual([]);
    expect(out.source).toContain('task deploy {\n    desc: "Ship it"\n\n    component Pipeline {');
    expect(out.source).toContain('existing Db {\n    desc: "Postgres"\n}');
    expect(out.source).toContain("communicates Api -> Db via SQL");
    expect(analyze(out.source).ok).toBe(true);
  });

  it("refuses loose components when the spec has tasks", () => {
    const m: BlockModel = { ...model(), nodes: [...model().nodes, newNode("component", "Loose")] };
    const out = syncModel(SPEC, m);
    expect(out.source).toBe(SPEC);
    expect(out.messages[0]).toContain("into a task");
  });

  it("keeps detached blocks unchanged", () => {
    const m = update(model(), "component:Api.Login", () => undefined);
    const out = syncModel(SPEC, { ...m, detached: new Set(["component:Api.Login"]) });
    expect(out.source).toBe(SPEC);
  });

  it("updates a connection", () => {
    const m = update(model(), "relation:0", (n) => ({ ...n, via: "gRPC", target: "Api" }));
    expect(syncModel(SPEC, m).source).toContain("communicates Ui -> Api via gRPC");
  });

  it("edits settings and keyword declarations", () => {
    let m = update(model(), "settings", (n) => setFieldValue(n, "output", "txt"));
    m = update(m, "keyword:risk", (n) => ({ ...setFieldValue(n, "inherit", "false"), name: "danger" }));
    const out = syncModel(SPEC, m).source;
    expect(out).toContain("output: txt");
    expect(out).toContain("keyword danger {");
    expect(out).toContain("inherit: false");
    expect(out).toContain('danger: "high"');
    expect(analyze(out).ok).toBe(true);
  });

  it("reports operations that fail", () => {
    const m = update(model(), "component:Api", (n) => ({ ...n, name: "not valid" }));
    const out = syncModel(SPEC, m);
    expect(out.messages[0]).toContain("not a valid");
    expect(out.source).toBe(SPEC);
  });
});

describe("model helpers", () => {
  it("offers all references and maps diagnostics to blocks", () => {
    const src = SPEC.replace("needs: Api.Login", "needs: Api.Nope");
    const analysis = analyze(src);
    const m = model(src);
    expect(referenceOptions(m)).toEqual(expect.arrayContaining(["Api", "Api.Login", "Api.Nope", "backend", "Ui"]));
    const byBlock = diagnosticsByBlock(m, analysis.diagnostics, (d) => d.span?.start ?? 0);
    expect([...byBlock.keys()]).toEqual(["field:component:Ui:needs:0"]);
  });
});

describe("round trip over all golden inputs", () => {
  it("syncing an unchanged model never changes the text", () => {
    const dir = join(import.meta.dirname, "../../../fixtures/golden");
    for (const id of readdirSync(dir)) {
      const src = readFileSync(join(dir, id, "input.plang"), "utf8");
      const parsed = parse(src);
      if (parsed.errors.length > 0) continue;
      const result = syncModel(src, modelFromDocument(parsed.document, analyze(src)));
      expect(result.source, id).toBe(parsed.document.source);
    }
  });
});

describe("new empty blocks", () => {
  it("keeps a field block that was just dropped in, even before it has text", () => {
    const m = update(model(), "component:Api.Login", (n) => ({ ...n, fields: [...n.fields, newField("logic", "text", "")] }));
    const out = syncModel(SPEC, m).source;
    expect(out).toContain('desc: "Login endpoint"\n            logic: ""');
  });

  it("keeps a reference block that has no target yet", () => {
    const m = update(model(), "component:Api.Login", (n) => ({ ...n, fields: [...n.fields, newField("needs", "ref", "")] }));
    const out = syncModel(SPEC, m).source;
    expect(out).toContain("needs: []");
    const again = model(out);
    const login = again.nodes.flatMap((t) => t.children).flatMap((c) => c.children).find((n) => n.id === "component:Api.Login");
    expect(login?.fields.filter((f) => f.key === "needs").map((f) => f.value)).toEqual([""]);
    expect(syncModel(out, again).source).toBe(out);
  });
  it("adds fields to a component that was just added", () => {
    const step1 = syncModel(SPEC, update(model(), "task:backend", (n) => ({ ...n, children: [...n.children, newNode("component", "NewComponent")] }))).source;
    const step2 = syncModel(step1, update(model(step1), "component:NewComponent", (n) => ({ ...n, fields: [newField("desc", "text", "")] }))).source;
    expect(step2).toContain('component NewComponent {\n        desc: ""\n    }');
  });
});
