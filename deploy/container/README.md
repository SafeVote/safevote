# Local Format 2 container rehearsal

**Synthetic elections only.** The organizer, voting devices and authorities share a machine. Guardian secrets are public test values. Do not use real voters or ballots.

## Run a poll

On Linux, use a non-root account with a local Docker Engine, Compose v2 with `up --wait`, Make and OpenSSL. From the repository root run

```sh
make stack
```

Keep that terminal open. It prints a temporary files directory and an organizer registration link. Follow the [two-account rehearsal](../../docs/organizer.md#run-a-complete-format-2-test-election) with these changes.

1. Save each signing request **inside the printed files directory**. The browser and the poll see that directory at the same absolute path. Your ordinary downloads folder is outside the container.
2. Keep the approval codes, receipts and final record **outside** that directory. The launcher removes the project, its database volumes and the temporary files on exit. Type `quit` after downloading the final record.
3. Check the receipts against the saved record using the [offline checker](../../ui/receipt/README.md). Starting again creates a new election. Once the launcher exits, the temporary database is no longer available for replay.

If cleanup fails the launcher reports the project and retains the private directory. Remove that project's containers and volumes before removing its files. For a database you keep, use the [standalone PostgreSQL poll](../../docs/organizer.md#run-the-poll-with-postgresql).

## What runs

The [launcher](stack.sh) creates fresh credentials inside a private temporary directory. Use it for each poll. Running Compose directly skips the setup sequence.

| Service | Access | Lifetime |
| --- | --- | --- |
| PostgreSQL 17 | Private database volume and Unix socket, no TCP listener. [Initialization](init-poll.sh) creates separate owner and writer logins with SCRAM authentication. | One rehearsal |
| Provisioner | Owner login, socket, migration and grants. No network. | Exits before the poll starts |
| Poll | Guarded writer login with [eight function grants](../postgres/README.md#install-a-fresh-test-database), read-only socket mount and private working directory. No migration or owner login. | Interactive terminal session |

The poll container gets a quota of 2 CPUs, 2 GiB of memory and 512 processes and threads combined. The memory-plus-swap limit is also 2 GiB, so there is no extra swap allowance. These limits apply to the poll and its child processes together. PostgreSQL, the provisioner and the browser run separately. Use a Linux host that supports these Docker resource limits.

The poll uses Linux host networking to preserve the different loopback origins for passkeys and voting. Only the organizer listens on `localhost:9090`. The terminal prints the voter's separate `127.0.0.1` address after approval. The poll runs under your numeric user and group IDs. Host networking does not isolate outbound connections. Use a local Linux daemon. Docker Desktop and remote daemons are outside this rehearsal.

The [poll supervisor](../../scripts/dev/poll-recording.ts) keeps the witnessed history and clock in `prefix.sqlite`, pending work in `reservation.sqlite` and closing progress in `close.sqlite`. For a voter-site restart, preserve these journals and each [signer pair](../../docs/organizer.md#restart-the-voter-site-during-a-poll) as it appears under `build/reviews/<id>/private/` in the temporary working directory.

| Signing step | Signer file | Checkpoint file |
| --- | --- | --- |
| Close voting | `voting-signer.sqlite` | `voting-checkpoint.sqlite` |
| Close the canvass | `canvass-signer.sqlite` | `canvass-checkpoint.sqlite` |
| Witness both closes | `close-witness-signer.sqlite` | `close-witness-checkpoint.sqlite` |
| Witness the final count | `count-witness-signer.sqlite` | `count-witness-checkpoint.sqlite` |

Restarting the voter site reopens the same files and PostgreSQL writer. Each witness pair preserves the original signing time and the signatures already verified for its note. The stack offers no database writer handoff. Losing the host can lose all these copies together.

For [database replay](../postgres/README.md#replay-a-completed-supervised-poll) you need the stopped poll’s three recorder journals, the original database and writer access, plus both approved pins. The stack removes those local stores on exit. Choose the standalone poll from the outset if you need later database replay. Keep private journals off public download sites.

## Browser checks

Install the [developer tools](../../docs/development.md) and run

```sh
make browser-engines ENGINES=chromium
make stack-test
```

Without Docker, `make hosted-format2-test` runs the [bootstrap check](../postgres/test-bootstrap.ts) against a disposable cluster. It substitutes a Node PostgreSQL client for `psql` and exercises the shell script, rejection of malformed secrets, SCRAM logins and owner provisioning. It cannot test the image entrypoint or mounts.

The [browser test](../../tests/test_poll.ts) uses three passkey accounts, checks wrong hosts and cross-origin requests, replaces a credential, restarts the voter site and closes the election. It checks the served tally, reruns the packaged verifier, recovers the same bytes after the poll process exits but before stack cleanup, rejects replay with either custody journal missing and checks all three receipts offline.

The [Linux workflow](../../.github/workflows/container.yml) runs both container tests. Once the organizer starts, each test uses `docker inspect` to check that the named poll container is running with all four limits. The quota checks remain mandatory.

### Poll resource use

Run `make poll-image-test` or `make stack-test` with a local Linux cgroup v2 host. Look for `Poll cgroup v2 before quit` in the test log. After the final tally readback, the [test](../../tests/poll-container.ts) reads the named container’s counters directly on the host. It checks that the poll PID belongs to the same Docker cgroup before and after the reads.

| Field | What the kernel recorded |
| --- | --- |
| `peakMemoryBytes` | Peak memory charged to the group, including cache. This differs from a sum of process RSS. |
| `cpuUsec`, `periods`, `throttledPeriods`, `throttledUsec` | CPU time in microseconds, quota periods, periods with throttling and accumulated throttled microseconds. These durations can differ from wall time. |
| `memoryMaxEvents`, `oomEvents`, `oomKills`, `taskMaxEvents` | Memory limit events, out-of-memory events, processes killed by the OOM killer and task limit events. |

Each counter covers container startup through its own read. This includes the supervisor, signing and verification children, voter-site restarts and handover. It excludes shutdown, offline replay, PostgreSQL, provisioning and Chromium. Hidden, missing or inconsistent counters produce `unavailable`. A poll that exits early may produce no sample. These observations have no pass threshold. The three-ballot journey cannot establish sustained capacity. Run `node tests/test_poll_resources.ts` for [synthetic counter checks](../../tests/test_poll_resources.ts) without Docker.

The [hosted Linux rehearsal](https://github.com/SafeVote/safevote/actions/runs/48763824097/job/149910320579) at `62b37c3` returned counters for both runs. The poll shared a two-CPU quota, 2 GiB memory limit and 512-task limit across its processes.

| Poll | Peak memory in bytes | CPU seconds | Throttled periods | Throttled time |
| --- | ---: | ---: | ---: | ---: |
| Standalone | 292,401,152 | 111.675 | 4 of 1,127 | 194,286 µs |
| Compose | 290,377,728 | 112.996 | 5 of 1,135 | 214,710 µs |

Both runs recorded zero memory limit events, out-of-memory events, OOM kills and task limit events. Both completed the replacement, handover, tally and offline receipt checks.

## Format 2 poll image

`make poll-image` builds `safevote-poll:local`. The image contains the [standalone poll package](../../docs/organizer.md#package-the-postgresql-poll) with the Format 2 Lean executable. It needs a separately provisioned database.

`make poll-image-test` runs the same browser test with a disposable host PostgreSQL cluster. Install the PostgreSQL server binaries and Chromium first. The standalone test mounts the socket file and uses local trust authentication for that temporary cluster. The Compose test instead exercises the container's own initialization and password checks.

## Inspect the application files

`make poll-image-test` and `make stack-test` copy `/app` from a stopped
poll container and compare every path with the expected package.
The stack also checks the provisioning image before its first database
connection. The [inventory](image-files.ts) rejects empty directories,
links, special files and unexpected or missing paths, including hidden
files in npm packages. It checks names and file types. The [rebuild
comparison](#compare-clean-image-builds) separately checks image bytes.

The [whole-image check](image_contents.py) reads the saved OCI layers on the host. It compares the inherited layers with the pinned Node image and the added files with the separately built poll package. It also checks the PostgreSQL image ID against the Compose pin. The [container workflow](../../.github/workflows/container.yml) prepares both references and sets `SV_CHECK_IMAGE_CONTENTS=1` for the standalone and Compose rehearsals. The [offline tests](test_image_contents.py) cover unexpected paths, file metadata and content changes.

On [Linux at `0798432d`](https://github.com/SafeVote/safevote/actions/runs/48843157366/job/150188303586), both poll images inherited five pinned Node layers and matched all 5,013 expected paths across their four added layers. The Compose provisioner matched 199 paths across nine added layers. The running PostgreSQL container matched the pinned `17.12-bookworm` image. These counts apply to that revision.

For a dependency update, review the package tarballs against the lock.
In a clean copy run `npm ci --omit=dev --ignore-scripts` in `deploy`
and `remote/organizer`. Review the changed file lists before updating
their digests. Each digest covers the sorted paths relative to that
`node_modules` directory, separated by NUL bytes with no trailing NUL.
The inventory includes npm’s hidden lock file.

## Compare clean image builds

Use a Linux x86-64 host with Python 3.9+, Git, Docker Engine, Buildx and network access. From the repository root run

```sh
python3 -IB deploy/container/reproduce.py
```

Or select **Run workflow** in [Container rehearsal](https://github.com/SafeVote/safevote/actions/workflows/container.yml) and enable **Also rebuild and compare the poll and provision images twice**. The comparison runs alongside the browser rehearsal. The regular push and Full CI checks run [the comparison tests](test_reproduce.py) without the extra builds.

The [script](reproduce.py) archives `HEAD` once. Uncommitted edits stay out. Each round uses a new [BuildKit container](https://docs.docker.com/build/builders/drivers/docker-container/) pinned by digest. Only the two targets within a round share compiled stages. The [OCI exporter](https://docs.docker.com/build/exporters/oci-docker/) uses the commit time for `SOURCE_DATE_EPOCH` and rewrites layer timestamps. The script checks each image’s default command against the requested role. It checks the exact manifest, configuration and ordered layer blobs against their sizes and SHA-256 digests. Compare the two sets of digests in the log to locate a difference. The script removes its builders and temporary exports. It never publishes images or replaces the rehearsal tags.

At [`62b37c3`](https://github.com/SafeVote/safevote/actions/runs/48763824097/job/149910320157), two fresh builders used the same source archive and pinned Debian snapshots. The image manifests, configurations and every ordered layer matched.

| Target | Layers | Manifest SHA-256 |
| --- | ---: | --- |
| Poll | 9 | `87cd79d6936a9f004ed2b1d0d72c77de33fa01687a72e48468dce81ef52ed59d` |
| Provision | 14 | `85267675cabcf3f1d30656c273d3d3110063423dad56f4107064722aa8a21f65` |

A match covers the two unsigned Linux images on one host. It excludes the outer layout index, provenance and SBOM attestations, the upstream PostgreSQL image and the development container. Image signing, independent hosts and fully archived inputs remain open.

### Debian build packages

The [builder](install-build-deps.sh) uses the [Debian archive](https://snapshot.debian.org/archive/debian/20261211T023316Z/) for Bookworm and updates, and the [security archive](https://snapshot.debian.org/archive/debian-security/20261211T041510Z/) for security fixes. These inputs cover both the Lean and Wasm build stages. The development container follows live repositories.

The slim base starts without CA certificates, so APT fetches over HTTP. It verifies the signed metadata with the base image’s Debian keyring. The script also checks each exact `InRelease` SHA-256 before installation. APT checks the indexes and packages against that metadata. Only the [archive expiry check](https://manpages.debian.org/bookworm/apt/sources.list.5.en.html) is disabled for these fixed sources. An unavailable snapshot stops the build after retries.

To pick up security fixes, review new timestamps for both archives and update all three digests together. Verify each downloaded `InRelease` with `gpgv --keyring /usr/share/keyrings/debian-archive-keyring.gpg InRelease` before recording its SHA-256. Run both browser rehearsals and repeat the clean image comparison.

## Development container

[.devcontainer/devcontainer.json](../../.devcontainer/devcontainer.json) builds the `dev` stage of the same [Dockerfile](Dockerfile): the pinned Lean toolchain, Node 24, Make, a C compiler, Python 3, OpenSSL, Chromium and PostgreSQL server binaries. It then runs `make doctor` and `make build web hosted-install browser-install`. `CHROMIUM`, `BROWSER_BIN` and `PG_BINDIR` are preset.

Also untested. Known risks:

- Open a fresh clone or a container volume. Host build output in `.lake/`, `build/` or `node_modules/` belongs to another platform.
- Chromium's sandbox may refuse to start in an unprivileged container. The tests do not pass `--no-sandbox`. Adjust the container's security options locally and do not commit a weaker default.
- Debian 12 ships PostgreSQL 15. The reference run in the hosting guide used 17.
- The five native host toolchains for `make clients` are not included.
