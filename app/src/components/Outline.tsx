import { useState } from "react";
import type { TreeNode } from "../lib/tree";
import { countDiagnostics } from "../lib/tree";

const ICONS: Record<TreeNode["kind"], string> = {
  settings: "⚙",
  task: "▣",
  component: "◆",
  existing: "◇",
  relation: "⇄",
};

interface Props {
  readonly nodes: readonly TreeNode[];
  readonly selected: string | undefined;
  readonly onSelect: (id: string) => void;
}

export function Outline({ nodes, selected, onSelect }: Props) {
  if (nodes.length === 0) return <p className="empty">The spec is empty.</p>;
  return (
    <ul className="tree" role="tree">
      {nodes.map((n) => (
        <OutlineNode key={n.id} node={n} depth={0} selected={selected} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function OutlineNode({ node, depth, selected, onSelect }: { node: TreeNode; depth: number } & Omit<Props, "nodes">) {
  const [open, setOpen] = useState(true);
  const { errors, warnings } = countDiagnostics(node);
  const hasChildren = node.children.length > 0;
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={selected === node.id}>
      <div
        className={`tree-row kind-${node.kind}${selected === node.id ? " selected" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(node.id)}
        title={node.desc}
      >
        <button
          className="twisty"
          aria-label={open ? "Collapse" : "Expand"}
          style={{ visibility: hasChildren ? "visible" : "hidden" }}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? "▾" : "▸"}
        </button>
        <span className="icon">{ICONS[node.kind]}</span>
        <span className="label">{node.label}</span>
        {node.kind === "relation" && node.desc ? <span className="muted"> via {node.desc}</span> : null}
        {errors > 0 ? <span className="badge error">{errors}</span> : null}
        {warnings > 0 ? <span className="badge warning">{warnings}</span> : null}
      </div>
      {hasChildren && open ? (
        <ul role="group">
          {node.children.map((c) => (
            <OutlineNode key={c.id} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
