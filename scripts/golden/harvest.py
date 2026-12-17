"""Harvest golden files from the original Python implementation of PromptLang.

Usage:
    python scripts/golden/harvest.py <path-to-PromptLanguage_Interpreter> [<out-dir>]

The script runs the reference test suite, records every PromptLang source that the tests
feed into the lexer, adds the example specs, and stores for each source what the Python
implementation produces:

    fixtures/golden/<id>/input.plang      the source
    fixtures/golden/<id>/expected.json    name, parse error or diagnostics, output file names
    fixtures/golden/<id>/out/<file>       generated prompt files, byte for byte

Diagnostics are stored with level and position. Their German message text is kept for
reference only; the TypeScript port reports English messages.
"""
from __future__ import annotations

import io
import json
import shutil
import sys
import unittest
from pathlib import Path


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    ref = Path(sys.argv[1]).resolve()
    out_root = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[2] / "fixtures" / "golden"

    sys.path.insert(0, str(ref))
    sys.path.insert(0, str(ref / "tests"))
    import promptlang.parser as parser_mod
    from promptlang import compile_source
    from promptlang.errors import PromptLangError, ValidationError
    from promptlang.parser import parse
    from promptlang.validator import validate

    # 1. Record every source the reference tests tokenize.
    seen: dict[str, None] = {}
    original = parser_mod.tokenize

    def recording_tokenize(source: str):
        seen.setdefault(source, None)
        return original(source)

    parser_mod.tokenize = recording_tokenize
    suite = unittest.defaultTestLoader.discover(str(ref / "tests"), top_level_dir=str(ref / "tests"))
    result = unittest.TextTestRunner(stream=io.StringIO(), verbosity=0).run(suite)
    parser_mod.tokenize = original
    if not result.wasSuccessful():
        print("Reference test suite failed; golden files not written.", file=sys.stderr)
        return 1

    cases: list[tuple[str, str, str]] = []  # (id, name, source)
    for example in sorted((ref / "examples").glob("*.plang")):
        text = example.read_text(encoding="utf-8")
        cases.append((f"example-{example.stem}", example.stem, text))
        seen.pop(text, None)
    for i, text in enumerate(seen, start=1):
        cases.append((f"case-{i:03d}", "test", text))

    # 2. Compute the expected result of every case.
    if out_root.exists():
        shutil.rmtree(out_root)
    for case_id, name, text in cases:
        case_dir = out_root / case_id
        case_dir.mkdir(parents=True)
        (case_dir / "input.plang").write_bytes(text.encode("utf-8"))
        expected: dict = {"name": name}
        try:
            doc = parse(text)
        except PromptLangError as e:
            expected["parseError"] = {"line": e.pos.line if e.pos else None, "col": e.pos.col if e.pos else None, "messageDe": e.message}
        else:
            _, diags = validate(doc, default_name=name)
            expected["diagnostics"] = [
                {"level": d.level, "line": d.pos.line if d.pos else None, "col": d.pos.col if d.pos else None, "messageDe": d.message}
                for d in diags
            ]
            if not any(d.level == "error" for d in diags):
                try:
                    files, _ = compile_source(text, name=name)
                except ValidationError:  # pragma: no cover - validate said there were no errors
                    raise
                expected["files"] = [fname for fname, _ in files]
                (case_dir / "out").mkdir()
                for fname, content in files:
                    (case_dir / "out" / fname).write_bytes(content.encode("utf-8"))
        (case_dir / "expected.json").write_bytes(
            (json.dumps(expected, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
    print(f"{len(cases)} golden cases written to {out_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
