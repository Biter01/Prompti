import type { Diagnostic } from "@prompti/core";
import { basename, taskOverview } from "@prompti/core";
import { useMemo, useState } from "react";
import { Details } from "./components/Details";
import { Outline } from "./components/Outline";
import { Problems } from "./components/Problems";
import { SourceView } from "./components/SourceView";
import { Tasks } from "./components/Tasks";
import type { Session } from "./lib/session";
import { buildTree, findNode, nodeAt, offsetOf, taskOf } from "./lib/tree";
import { useSession } from "./useSession";

type Tab = "details" | "prompt" | "source";

export function App({ session }: { session: Session }) {
  const state = useSession(session);
  const [selected, setSelected] = useState<string>();
  const [selectedTask, setSelectedTask] = useState<string>();
  const [tab, setTab] = useState<Tab>("details");
  const [newName, setNewName] = useState<string>();

  const analysis = state.analysis;
  const tree = useMemo(() => (analysis ? buildTree(analysis.document, analysis.diagnostics) : []), [analysis]);
  const tasks = useMemo(
    () => (analysis?.program ? taskOverview(analysis.program, analysis.files, state.status) : []),
    [analysis, state.status],
  );
  const node = selected ? findNode(tree, selected) : undefined;
  const promptTask = selectedTask ?? taskOf(analysis, node) ?? tasks[0]?.name;
  const promptIndex = tasks.findIndex((t) => t.name === promptTask);
  const prompt = promptIndex >= 0 ? analysis?.files[promptIndex] : undefined;
  const errors = analysis?.diagnostics.filter((d) => d.level === "error").length ?? 0;

  const showDiagnostic = (d: Diagnostic) => {
    if (!analysis) return;
    const at = d.span?.start ?? (d.pos ? offsetOf(analysis.document.source, d.pos.line, d.pos.col) : 0);
    const hit = nodeAt(tree, at);
    if (hit) {
      setSelected(hit.id);
      setSelectedTask(undefined);
      setTab("details");
    }
  };

  return (
    <div className="app">
      <header className="toolbar">
        <span className="brand">Prompti</span>
        <button onClick={() => void session.pickFolder()}>Open folder…</button>
        {state.folder ? (
          <span className="folder" title={state.folder}>
            <bdi dir="ltr">{state.folder}</bdi>
          </span>
        ) : null}
        {state.specs.length > 1 ? (
          <select value={state.specPath} onChange={(e) => void session.openSpec(e.target.value)} aria-label="Spec">
            {state.specs.map((s) => (
              <option key={s} value={s}>
                {basename(s)}
              </option>
            ))}
          </select>
        ) : state.specPath ? (
          <span className="spec">{basename(state.specPath)}</span>
        ) : null}
        {state.folder ? (
          newName === undefined ? (
            <button onClick={() => setNewName("")}>New spec</button>
          ) : (
            <form
              className="new-spec"
              onSubmit={(e) => {
                e.preventDefault();
                void session.createSpec(newName).then(() => setNewName(undefined));
              }}
            >
              <input autoFocus placeholder="name" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <span className="muted">.plang</span>
              <button type="submit">Create</button>
              <button type="button" onClick={() => setNewName(undefined)}>
                Cancel
              </button>
            </form>
          )
        ) : null}
        <span className="spacer" />
        <button
          className="play"
          disabled={!state.specPath || errors > 0}
          title={errors > 0 ? "Fix the errors first" : "Write the prompt files into the project"}
          onClick={() => void session.play()}
        >
          ▶ Generate prompts
        </button>
      </header>

      {!state.folder ? (
        <main className="welcome">
          <h1>Plan software by stepwise refinement</h1>
          <p>Open the folder of your code repository. Prompti keeps the plan in a <code>.plang</code> file there and writes one prompt per task.</p>
          <button className="primary" onClick={() => void session.pickFolder()}>
            Open project folder…
          </button>
        </main>
      ) : !state.specPath ? (
        <main className="welcome">
          <h1>No spec in this folder yet</h1>
          <p>Create one to start modelling.</p>
          <button className="primary" onClick={() => setNewName("")}>
            New spec
          </button>
        </main>
      ) : (
        <div className="panes">
          <aside className="pane outline">
            <h3>Outline</h3>
            <Outline nodes={tree} selected={selected} onSelect={(id) => { setSelected(id); setSelectedTask(undefined); }} />
          </aside>
          <main className="pane center">
            <nav className="tabs" role="tablist">
              {(["details", "prompt", "source"] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "active" : undefined} onClick={() => setTab(t)}>
                  {t === "details" ? "Details" : t === "prompt" ? `Prompt${promptTask ? `: ${promptTask}` : ""}` : "Source (read only)"}
                </button>
              ))}
            </nav>
            <section className="tab-body">
              {tab === "details" ? <Details node={node} analysis={analysis} tasks={tasks} /> : null}
              {tab === "prompt" ? (
                prompt ? <pre className="prompt">{prompt.content}</pre> : <p className="empty">No prompt: the spec has errors or no tasks.</p>
              ) : null}
              {tab === "source" ? <SourceView source={state.source} /> : null}
            </section>
          </main>
          <aside className="pane side">
            <h3>Tasks</h3>
            <Tasks tasks={tasks} selected={promptTask} onSelect={(t) => { setSelectedTask(t); setTab("prompt"); }} />
            <h3>
              Problems {analysis && analysis.diagnostics.length > 0 ? <span className="count">{analysis.diagnostics.length}</span> : null}
            </h3>
            <Problems diagnostics={analysis?.diagnostics ?? []} onShow={showDiagnostic} />
          </aside>
        </div>
      )}

      <footer className="statusbar">
        {state.message ? (
          <span className="message error" onClick={() => session.dismissMessage()}>
            {state.message} ✕
          </span>
        ) : state.lastBuild ? (
          state.lastBuild.ok ? (
            <span>
              {state.lastBuild.written.length} prompt(s) written to {state.lastBuild.outDir}
              {state.lastBuild.deleted.length > 0 ? `, ${state.lastBuild.deleted.length} old prompt(s) removed` : ""} at{" "}
              {state.lastBuild.at.toLocaleTimeString()}
            </span>
          ) : (
            <span className="error">Nothing generated: the spec has errors.</span>
          )
        ) : (
          <span className="muted">{session.host.kind === "memory" ? "Browser demo: files are kept in memory." : ""}</span>
        )}
      </footer>
    </div>
  );
}
