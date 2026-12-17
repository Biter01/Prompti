import type { TaskOverview } from "@prompti/core";

const LABELS: Record<TaskOverview["status"], string> = {
  todo: "to do",
  in_progress: "in progress",
  blocked: "blocked",
  done: "done",
};

interface Props {
  readonly tasks: readonly TaskOverview[];
  readonly selected: string | undefined;
  readonly onSelect: (task: string) => void;
}

export function Tasks({ tasks, selected, onSelect }: Props) {
  if (tasks.length === 0) return <p className="empty">No tasks yet (fix the problems first).</p>;
  return (
    <ol className="tasks">
      {tasks.map((t) => (
        <li key={t.name} className={selected === t.name ? "selected" : undefined} onClick={() => onSelect(t.name)}>
          <div className="task-head">
            <span className="task-name">{t.name}</span>
            <span className={`status status-${t.status}`}>{LABELS[t.status]}</span>
          </div>
          <div className="task-meta">
            {t.ready ? <span className="ready">ready</span> : null}
            {t.dependsOn.length > 0 ? <span>after {t.dependsOn.join(", ")}</span> : null}
            <span className="file">{t.file}</span>
          </div>
          {t.note ? <div className="note">{t.note}</div> : null}
        </li>
      ))}
    </ol>
  );
}
