# Independent test oracles

The [codec](cbor.ts), [log](log.ts) and [composite signature oracle](composite.ts) run in vector generation, model tests and differential checks. The developer server, browser bundles and offline receipt checker reject dependencies on this folder. There is no runtime fallback to these implementations.

The [fixture group](group.ts) reads the public ElectionGuard parameters used to construct signed test records and run the shuffle experiment.

Make changes to the running protocol in [Lean](../../SafeVote/Format2/). Keep expected bytes independent of the implementation being tested. Run `make engine-test` for the short corpus and `make fuzz` for longer campaigns. A disagreement needs investigation before changing a recorded answer.
