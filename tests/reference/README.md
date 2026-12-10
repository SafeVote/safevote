# Independent test oracles

The [codec](cbor.ts), [log](log.ts) and [composite signature oracle](composite.ts) run in vector generation, model tests and differential checks. The developer server, browser bundles and offline receipt checker reject dependencies on this folder. There is no runtime fallback to these implementations.

The [fixture group](group.ts) reads the public parameters used to construct signed test records and run the shuffle experiment. The [historical primitives](box/primitives.ts) use those same numbers for Format 1 tests. Fixture generation can run without loading the old protocol or installing browser globals.

The [Format 1 ceremony builder](box/ceremony.ts) prepares historical operator fixtures for [ceremony tests](../test_ceremony.ts) and [registrar tests](../test_control.ts). The [Format 1 registrar](control/README.md) is a test-only model for enrollment, signed rosters, review and freeze. [Its tests](../test_control.ts) also check reserved blank-choice labels and pass the frozen roll to the Lean ceremony checker. The registrar and its offline roster helper have no deployed routes or operator commands.

Make changes to the running protocol in [Lean](../../SafeVote/Format2/). Keep expected bytes independent of the implementation being tested. Run `make engine-test` for the short corpus and `make fuzz` for longer campaigns. A disagreement needs investigation before changing a recorded answer.
