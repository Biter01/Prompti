export function SourceView({ source }: { source: string }) {
  const lines = source.split("\n");
  return (
    <pre className="source" aria-label="Source (read only)">
      {lines.map((line, i) => (
        <div key={i} className="source-line">
          <span className="line-no">{i + 1}</span>
          <span>{line || " "}</span>
        </div>
      ))}
    </pre>
  );
}
