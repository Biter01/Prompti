import { analyze } from "@prompti/core";
import { describe, expect, it } from "vitest";
import { buildGraph } from "./graph";

describe("buildGraph", () => {
  it("puts components into lanes and connects them", () => {
    const src = `existing Db {\n    desc: "db"\n}\n\ntask backend {\n    component Api {\n        desc: "api"\n        component Login {\n            desc: "l"\n        }\n    }\n}\n\ntask frontend {\n    component Ui {\n        desc: "ui"\n    }\n}\n\ncommunicates Ui -> Api.Login via HTTP\ncommunicates Api -> Db via SQL\n`;
    const g = buildGraph(analyze(src).program!);
    expect(g.lanes.map((l) => l.title)).toEqual(["existing", "backend", "frontend"]);
    expect(g.nodes.map((n) => [n.id, n.lane])).toEqual([["Db", 0], ["Api", 1], ["Api.Login", 1], ["Ui", 2]]);
    expect(g.edges).toEqual([{ from: "Ui", to: "Api.Login", via: "HTTP" }, { from: "Api", to: "Db", via: "SQL" }]);
  });
});
