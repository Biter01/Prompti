import type { Diagnostic } from "@prompti/core";

interface Props {
  readonly diagnostics: readonly Diagnostic[];
  readonly onShow: (d: Diagnostic) => void;
}

export function Problems({ diagnostics, onShow }: Props) {
  if (diagnostics.length === 0) return <p className="empty ok">No problems.</p>;
  return (
    <ul className="problems">
      {diagnostics.map((d, i) => (
        <li key={i} className={d.level} onClick={() => onShow(d)}>
          <span className="where">{d.pos ? `${d.pos.line}:${d.pos.col}` : "file"}</span>
          <span className="message">{d.message}</span>
        </li>
      ))}
    </ul>
  );
}
