# AGENTS.md

- Wirtschaftlichkeit (BKP, Erlös, Residualwert) is computed only by `computeWirtschaft()` in `src/lib/wirtschaft-engine.ts`; inputs come from `buildEngineInput()` in `src/lib/wirtschaft-input.ts` and table rows from `src/lib/wirtschaft-rows.ts` — why: card, report and PDF must show identical numbers.
- Per-value regulation citations live in `zone_rule_values`, written only by `extractRuleValues()` (`src/lib/regulation-values.server.ts`); quote/page validation is pure in `src/lib/regulation-values.ts` — why: every value must be traceable to a verified page quote.
