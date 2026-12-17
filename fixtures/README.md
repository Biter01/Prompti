# Fixtures

- `examples/` – example specs (`shop.plang` with tasks, `notizen.plang` without tasks).
- `golden/` – reference results of the original Python implementation of PromptLang,
  harvested with `scripts/golden/harvest.py`. Each case contains `input.plang`,
  `expected.json` (parse error or diagnostics with level and position, output file names)
  and the generated prompt files in `out/`, byte for byte.

The TypeScript core must reproduce every golden case. Do not edit these files by hand.
To regenerate them, run:

```bash
python scripts/golden/harvest.py <path-to-PromptLanguage_Interpreter>
```
