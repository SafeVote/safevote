# Working on SafeVote

Read [MASTER_PLAN.md](MASTER_PLAN.md) for the mission, current milestone and acceptance tests. The [remote design](docs/remote-design.md) explains the at-home voter journey and the boundary with ElectionGuard. Use [assurance notes](docs/assurance.md) for existing proof claims and the [protocol review](docs/protocol-review.md) for upstream versions and license boundaries. [SafeVote in short](docs/in-short.md) gives the idea in five steps for newcomers; keep it true when the design changes. [How it works](docs/how-it-works.md) is the plain-language account and the [glossary](docs/glossary.md) fixes the public terms.

The [Format 2 specification](docs/spec/README.md) governs the `make dev` rehearsal. The default `safevote` executable, all voter and organizer pages and all [five public clients](docs/clients.md) use Format 2. Swift, Kotlin, Rust and Python call the native C interface. Node TypeScript calls the local `safevote` executable. Browsers run Lean through WebAssembly.

The old `sv-box-1` HTTP, operator and deployment commands are gone. `make build` omits `safevote-reference`. The historical storage and dispute checks in `make reference-test` and the historical hosted checks in `make hosted-test` build it automatically. Use `make reference-cli` to build it separately.

Implement voting rules, ballot sealing and recounting once in [the shared Lean core](docs/shared-core.md). Keep independent TypeScript checks under tests. Never add a second shipping implementation of a Lean voting rule. Retire Format 1 fixtures with their last test callers.

Before changing an interface, read [how the interfaces are built](docs/interfaces.md): logic and views are kept apart. To change or render the explainer film, read [the film's guide](video/README.md): `make video` renders it with its sound. Follow [CONTRIBUTING.md](CONTRIBUTING.md) and run `make check` before handing off. Keep milestone status in the master plan so the next agent has one place to resume, and add what you leave unfinished to [open work](docs/open-work.md), the list of what remains to be done.
