import { analyze } from "@prompti/core";
import { describe, expect, it } from "vitest";
import { buildTree, countDiagnostics, findNode, nodeAt, offsetOf, taskOf } from "./tree";

const SPEC = `existing Db {
    desc: "Postgres"
}

task backend {
    component Api {
        desc: "API"
        needs: Db
        component Login {
            desc: "Login"
            needs: Nope
        }
    }
}

communicates Api -> Db via SQL
`;

describe("tree", () => {
  it("mirrors the document in source order", () => {
    const tree = buildTree(analyze(SPEC).document);
    expect(tree.map((n) => [n.kind, n.label])).toEqual([
      ["existing", "Db"],
      ["task", "backend"],
      ["relation", "Api → Db"],
    ]);
    expect(findNode(tree, "component:Api.Login")?.desc).toBe("Login");
  });

  it("attaches diagnostics to the innermost node", () => {
    const analysis = analyze(SPEC);
    const tree = buildTree(analysis.document, analysis.diagnostics);
    const login = findNode(tree, "component:Api.Login");
    expect(login?.diagnostics.map((d) => d.level)).toEqual(["error"]);
    expect(countDiagnostics(tree[1]!)).toEqual({ errors: 1, warnings: 0 });
  });

  it("finds nodes by offset and their task", () => {
    const analysis = analyze(SPEC.replace("Nope", "Db"));
    const tree = buildTree(analysis.document);
    const at = SPEC.indexOf('desc: "Login"');
    const node = nodeAt(tree, at);
    expect(node?.id).toBe("component:Api.Login");
    expect(taskOf(analysis, node)).toBe("backend");
    expect(offsetOf("ab\ncd", 2, 2)).toBe(4);
  });

  it("still shows a partial tree when the syntax is broken", () => {
    const analysis = analyze(SPEC.replace('desc: "API"', 'desc "API"'));
    expect(analysis.ok).toBe(false);
    const tree = buildTree(analysis.document, analysis.diagnostics);
    expect(tree.map((n) => n.label)).toContain("backend");
  });
});
