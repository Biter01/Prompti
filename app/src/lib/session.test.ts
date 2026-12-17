import { addComponent, rename, str } from "@prompti/core";
import { describe, expect, it } from "vitest";
import { MemoryHost } from "../host/memoryHost";
import { Session } from "./session";

const SPEC = 'task backend {\n    component Api {\n        desc: "API"\n    }\n}\n';

async function open(files: Record<string, string> = { "/repo/app.plang": SPEC }) {
  const host = new MemoryHost(files, "/repo");
  const session = new Session(host);
  await session.pickFolder();
  return { host, session };
}

describe("Session", () => {
  it("opens the only spec of a folder", async () => {
    const { session } = await open();
    expect(session.state.specPath).toBe("/repo/app.plang");
    expect(session.state.analysis?.ok).toBe(true);
    expect(session.state.analysis?.files.map((f) => f.name)).toEqual(["01-backend.md"]);
  });

  it("opens a picked .plang file with its folder as the project folder", async () => {
    const host = new MemoryHost({ "/repo/plans/shop.plang": SPEC, "/repo/plans/other.plang": SPEC, "/repo/app.plang": SPEC }, "/repo");
    const session = new Session(host);
    await session.pickSpec();
    expect(session.state.folder).toBe("/repo/plans");
    expect(session.state.specPath).toBe("/repo/plans/shop.plang");
    expect(session.state.specs).toEqual(["/repo/plans/other.plang", "/repo/plans/shop.plang"]);
  });
  it("writes every edit to disk and re-analyzes", async () => {
    const { host, session } = await open();
    const ok = await session.edit((s) => addComponent(s, { kind: "task", name: "backend" }, "Db", { fields: [{ name: "desc", value: str("Database") }] }));
    expect(ok).toBe(true);
    expect(host.files.get("/repo/app.plang")).toContain("component Db {");
    expect(session.state.analysis?.program?.components.has("Db")).toBe(true);
  });

  it("shows edit errors and leaves the file alone", async () => {
    const { host, session } = await open();
    const ok = await session.edit((s) => rename(s, { kind: "component", path: "Api" }, "not valid"));
    expect(ok).toBe(false);
    expect(session.state.message).toContain("not a valid");
    expect(host.files.get("/repo/app.plang")).toBe(SPEC);
  });

  it("picks up changes made by others", async () => {
    const { host, session } = await open();
    let notified = 0;
    session.subscribe(() => notified++);
    host.externalWrite("/repo/app.plang.state.json", '{"tasks":{"backend":{"status":"done"}}}');
    await new Promise((r) => setTimeout(r, 0));
    expect(session.state.status.tasks.backend?.status).toBe("done");
    host.externalWrite("/repo/app.plang", SPEC.replace("API", "REST API"));
    await new Promise((r) => setTimeout(r, 0));
    expect(session.state.source).toContain("REST API");
    expect(notified).toBeGreaterThanOrEqual(2);
  });

  it("generates prompts with the play button", async () => {
    const { host, session } = await open();
    const summary = await session.play();
    expect(summary?.written).toEqual(["/repo/prompts/01-backend.md"]);
    expect(host.files.has("/repo/prompts/.promptlang-manifest.json")).toBe(true);
  });

  it("creates a new spec from the template", async () => {
    const { host, session } = await open({});
    expect(session.state.specPath).toBeUndefined();
    await session.createSpec("shop");
    expect(session.state.specPath).toBe("/repo/shop.plang");
    expect(session.state.analysis?.ok).toBe(true);
    expect(host.files.get("/repo/shop.plang")).toContain('name: "shop"');
    await session.createSpec("shop");
    expect(session.state.message).toContain("already exists");
    await session.createSpec("bad name");
    expect(session.state.message).toContain("not a valid file name");
  });
});
