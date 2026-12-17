import type { Analysis, TaskOverview } from "@prompti/core";
import { componentInfo } from "@prompti/core";
import type { TreeNode } from "../lib/tree";

/** Read-only details of the selected node: fields with their origin, diagnostics. */
interface Props {
  readonly node: TreeNode | undefined;
  readonly analysis: Analysis | undefined;
  readonly tasks: readonly TaskOverview[];
}

export function Details({ node, analysis, tasks }: Props) {
  if (node === undefined) return <p className="empty">Select a task or component in the outline.</p>;
  const info = node.ref.kind === "component" && analysis?.program ? componentInfo(analysis.program, node.ref.path) : undefined;
  return (
    <div className="details">
      <h2>
        <span className="kind">{node.kind}</span> {node.label}
      </h2>
      {node.desc && node.kind !== "relation" ? <p className="desc">{node.desc}</p> : null}
      {node.ref.kind === "task" ? <TaskDetails task={tasks.find((t) => node.ref.kind === "task" && t.name === node.ref.name)} /> : null}
      {info ? (
        <table className="fields">
          <tbody>
            {info.fields.map((f) => (
              <tr key={f.name}>
                <th>{f.label}</th>
                <td>
                  {f.values.length > 1 ? (
                    <ul>
                      {f.values.map((v, i) => (
                        <li key={i}>{v}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="value">{f.values[0]}</span>
                  )}
                  {f.origin ? <span className="origin"> from {f.origin.replace(/^task:/, "task ")}</span> : null}
                </td>
              </tr>
            ))}
            {info.connections.length > 0 ? (
              <tr>
                <th>connections</th>
                <td>
                  <ul>
                    {info.connections.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function TaskDetails({ task }: { task: TaskOverview | undefined }) {
  if (task === undefined) return null;
  return (
    <table className="fields">
      <tbody>
        <tr>
          <th>status</th>
          <td>
            <span className={`status status-${task.status}`}>{task.status.replace("_", " ")}</span>
            {task.note ? <span className="origin"> {task.note}</span> : null}
          </td>
        </tr>
        <tr>
          <th>depends on</th>
          <td>{task.dependsOn.length > 0 ? task.dependsOn.join(", ") : "nothing"}</td>
        </tr>
        <tr>
          <th>components</th>
          <td>{task.components.join(", ")}</td>
        </tr>
        <tr>
          <th>prompt file</th>
          <td>{task.file}</td>
        </tr>
      </tbody>
    </table>
  );
}
