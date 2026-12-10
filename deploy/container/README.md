# Local container stack

**The Compose stack still runs Format 1.** The [standalone poll image](#format-2-poll-image) uses Format 2. For the Format 2 voter and organizer, use [the local poll](../../docs/organizer.md#run-a-complete-format-2-test-election) or `make hosted-format2-browser-test` with a disposable PostgreSQL cluster. The [cutover checklist](../../docs/open-work.md#replace-format-1) tracks what the container still needs.

**The default services and the hosted profile are rehearsed in CI on Linux x86-64. The development container has never been run.** The [container workflow](../../.github/workflows/container.yml) includes the original two Compose rehearsals and a separate Format 2 image job. The first starts the election, organizer and voter services. It checks that both sites answer and report healthy and that each service runs as a non-root user and cannot write its own files. It then casts one practice ballot from the command line, verifies the signed receipt, closes a two-minute election and has the verifier in the image find that receipt counted in the served record. The second does the same through the hosted profile: the ingress serves the provisioned election over TLS, reserves a signed ballot and refuses an unsigned one, the stand-in archive retains the ballot and signs its receipt, and after the close the verifier finds that receipt counted in the record the ingress serves. Nothing here has run on another architecture or with a ballot cast through a browser in a container.

**Synthetic data only.** This is a research prototype. The stack co-locates every role's keys on one machine and generates throwaway secrets. Never enter a real name, roll, credential or ballot.

## Format 2 poll image

On a Linux machine with a local Docker Engine, run `make poll-image` to build `safevote-poll:local`. The `poll` target packages the two loopback sites, the Format 2 verifier and the PostgreSQL poll host. Provision the database outside the image. The [poll guide](../../docs/organizer.md#run-the-poll-with-postgresql) covers the two roles, login configuration and synthetic election steps.

For a disposable browser rehearsal, install the [developer tools](../../docs/development.md), PostgreSQL server binaries and Chromium. Run as an ordinary user with local Docker access.

```sh
make browser-engines ENGINES=chromium
make poll-image-test
```

The test creates a temporary cluster, provisions the writer and launches the poll under the invoking user's numeric ID. The browser runs on the Linux host. Host networking lets it reach the two loopback addresses. The test shares a working directory for assignment and signature files. The database uses a local Unix socket. Its temporary trust authentication belongs only in this disposable test.

The test exercises two passkey accounts, a replacement vote, supervised restarts, closing, offline receipt verification and recovery after shutdown. The workflow also builds an independent verifier and receipt checker on the host. Docker Desktop networking and remote Docker daemons are outside the tested configuration.

## One command

From the repository root, with Docker Compose v2:

```sh
docker compose -f deploy/container/compose.yaml up --build
```

The first build downloads the Lean toolchain named in [lean-toolchain](../../lean-toolchain) and compiles the verifier. Then open:

- [Organizer workspace](http://localhost:9090/) and [voter registration](http://localhost:9090/register)
- [Voter practice site](http://localhost:8080/)

Read the election code and the three practice voter key files from the `rehearsal` volume:

```sh
docker compose -f deploy/container/compose.yaml run --rm election cat /data/rehearsal/public/fingerprint.txt
docker compose -f deploy/container/compose.yaml run --rm election sh -c 'cat /data/rehearsal/voters/1.json; cat /data/rehearsal/voters/1.pass'
```

Cast a practice ballot without a browser. The command prints the signed receipt after checking it:

```sh
docker compose -f deploy/container/compose.yaml --profile cast run --rm --no-deps cast
```

The window lasts one hour by default. Set `SV_REHEARSAL_SECONDS` before the first start to change it. After it ends, produce the verified record. The voter site then serves it at `/record`.

```sh
docker compose -f deploy/container/compose.yaml --profile close run --rm finish
```

Remove everything, including generated keys and secrets:

```sh
docker compose -f deploy/container/compose.yaml --profile hosted --profile hosted-aws --profile hosted-cast --profile hosted-close --profile cast --profile close down -v
```

The election created here is independent of any election made in the organizer workspace. To serve an organizer-frozen election instead, follow the [organizer guide](../../docs/organizer.md) and run its `from-frozen` and `serve` commands with `docker compose run`.

## Services

| Service | Profile | What it runs | Published |
| --- | --- | --- | --- |
| `election` | default | One-shot `node remote/cli.ts init`. Creates a synthetic election with three practice voters, three guardians, four witnesses and an intake key in one volume. | None |
| `organizer` | default | `node remote/organizer/start.ts`, as `make organizer` does. Two SQLite stores and a generated session secret in the `organizer` volume. | `127.0.0.1:9090` |
| `voter` | default | `node remote/cli.ts serve` on the SQLite intake. Signs receipts with the local file key. | `127.0.0.1:8080` |
| `finish` | `close` | One-shot `node remote/cli.ts finish`. Freeze, witness, seal, decrypt, tally and install the record. | None |
| `cast` | `cast` | One-shot [cast.ts](cast.ts). Casts one ballot for a practice voter on the voter service's own network and verifies the receipt. | None |
| `hosted-secrets` | `hosted` | One-shot [hosted-init.sh](hosted-init.sh). Passwords, a throwaway CA, certificates and the writer token. | None |
| `postgres`, `authority` | `hosted` | Two PostgreSQL 17 servers with TLS: the ballot writer and the separate writer authority. | None |
| `hosted-schema` | `hosted` | One-shot [hosted-schema.sh](hosted-schema.sh). Installs the [schemas and grants](../postgres/) and six service logins. | None |
| `hosted-provision` | `hosted` | One-shot `node deploy/recovery.ts init` and `node deploy/worker.ts provision` with the owner logins. | None |
| `ingress` | `hosted` | `node deploy/serve.ts` with the `sv_in` and `sv_gate_in` logins. | `127.0.0.1:8443` |
| `archive` | `hosted` | [hosted.ts](hosted.ts) with the `sv_archive` and `sv_gate_archive` logins. Signs receipts with the practice intake key and retains each ballot as a file. A stand-in for AWS KMS and S3. | None |
| `cast-hosted` | `hosted-cast` | The same [cast.ts](cast.ts) against the ingress over TLS. Waits for the receipt and verifies it. | None |
| `hosted-finish` | `hosted-close` | One-shot [hosted-finish.sh](hosted-finish.sh). Freeze, rebuild the board from the archive, witness, seal, decrypt, tally and release the record to the ingress. | None |
| `worker` | `hosted-aws` | One bounded `node deploy/worker.ts drain` batch with AWS KMS and S3. Needs AWS. | None |

Every SafeVote container runs as a non-root user with a read-only root filesystem, no added capabilities and a temporary `/tmp`. The exception is `hosted-secrets`, which runs as root once to set file ownership. All ports bind the host's loopback address. Keep the host port equal to the container port: the services compare the `Host` header with their own origin.

The practice services listen on `127.0.0.1` unless given a TLS configuration. [expose.ts](expose.ts) starts the service and relays the container's network interface to that loopback port. It exists only for this stack. [healthcheck.ts](healthcheck.ts) probes the same port.

## What the hosted profile does and does not do

```sh
docker compose -f deploy/container/compose.yaml --profile hosted up --build
```

This loads the synthetic election into PostgreSQL and starts the [hosted ingress](../serve.ts) at `https://localhost:8443` with a certificate from the generated CA. A browser will warn about it. The ingress verifies returns in Lean and reserves slots. The `archive` service then signs each reserved ballot's receipt and retains the ballot, usually within a second.

Send it a practice ballot. The command waits for the receipt, verifies it and prints it:

```sh
docker compose -f deploy/container/compose.yaml --profile hosted --profile hosted-cast run --rm --no-deps cast-hosted
```

Until the ballot is retained the ingress answers `pending`. While it cannot take a request it answers `busy`. The command sends the same ballot again after either. When the ingress refuses a request without telling the voter why, its log names the reason as a line such as `Refused /cast writer-fenced`, at most once a second for each reason and with nothing about the voter or the request.

Close the hosted election after its window. This freezes the hosted intake, rebuilds the board from the archive, signs and tallies as the default `finish` service does, and releases the record to `https://localhost:8443/record`:

```sh
docker compose -f deploy/container/compose.yaml --profile hosted --profile hosted-close run --rm --no-deps hosted-finish
```

**The archive service is a stand-in.** The hosted design signs receipts with a key that never leaves AWS KMS and retains ballots in S3 under Object Lock. Here [standin.ts](standin.ts) signs with the practice election's intake key file and keeps each ballot as a file in a volume that this machine can rewrite. [hosted.ts](hosted.ts) runs the same `drainArchive` and `freeze` as [deploy/worker.ts](../worker.ts) with those two parts swapped. Use it for rehearsal only. What it leaves unexercised:

1. **The AWS adapters.** [deploy/aws.ts](../aws.ts) requires a KMS key ARN, a twelve-digit bucket owner and Object Lock in compliance mode. It runs only against in-memory doubles in `make hosted-test`. The `worker` service is wired for an election configured from `node deploy/worker.ts announcement` through the [separate operator ceremony](../../docs/remote-box.md#separate-operators), with `AWS_REGION`, `SV_KEY_ARN`, `SV_ARCHIVE_BUCKET`, `SV_ARCHIVE_OWNER`, `SV_RETAIN_UNTIL` and AWS credentials supplied by you. An S3 or KMS emulator has not been tried.
2. **Recovery and live checkpoints.** No writer handoff, recovery from the archive or witness checkpoint has run in a container.
3. **Separation of duties.** `hosted-finish` holds the close login and every witness and guardian key in one process.

**Two ballot boxes for one election.** The `voter` service on port 8080 and the `ingress` on port 8443 keep separate records for the same practice election. Use one or the other in a given rehearsal, and close only that one. The witnesses sign one close for an election and refuse a second.

A failed first start can leave partial state. Remove the volumes and start again.

## Environment variables

| Variable | Used by | Meaning |
| --- | --- | --- |
| `SV_REHEARSAL_SECONDS` | `election` | Length of the voting window from first start. Default 3600. |
| `SV_REHEARSAL_SQL_LOG` | `postgres`, `authority` | Set to `all` to have both database servers log the text of every SQL statement, without its parameters. Default `none`. |
| `SAFEVOTE_ORGANIZER_URL` | `voter`, `ingress` | Link back to the organizer. Fixed to `http://localhost:9090`. |
| `SV_HEALTH_PORT` | health probe | Loopback HTTP port to probe. Unset means healthy. |
| `SV_ELECTION_PIN` | hosted services | Read at start from `fingerprint.txt`. A real deployment pins it independently. |
| `SV_DATABASE_URL_FILE`, `SV_AUTHORITY_DATABASE_URL_FILE` | hosted services | Per-role connection URL files on each service's own secrets volume. |
| `SV_CA_FILE`, `SV_AUTHORITY_CA_FILE` | hosted services | The generated CA. A real deployment uses separate trust roots. |
| `SV_WRITER_TOKEN_FILE` | hosted services | Writer token from `node deploy/recovery.ts keygen`. |
| `PORT` | `ingress` | Fixed to 8443. |
| `AWS_REGION`, `SV_KEY_ARN`, `SV_ARCHIVE_BUCKET`, `SV_ARCHIVE_OWNER`, `SV_RETAIN_UNTIL` | `worker` | Passed through from your shell. See the [operator handoff](../../docs/hosting.md#hosted-operator-handoff). |

The organizer's optional `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SAFEVOTE_AUTH_SECRET` and `SAFEVOTE_ROSTER_POLICY` are deliberately not wired. The loopback workspace generates its own session secret.

Secrets live only in named volumes: `rehearsal` and `organizer` for the practice keys and session secret, and five `secrets-*` volumes for the hosted profile. Each hosted service mounts only its own. Nothing secret is in the image, the compose file or the build context. The [.dockerignore](../../.dockerignore) excludes key material, local databases and `.env` files.

## How this maps to the AWS design

| [Hosting design](../../docs/hosting.md) | Here | Difference that matters |
| --- | --- | --- |
| Organizer on a separate origin and account | `organizer` | Same machine and browser profile. Ports do not isolate cookies or passkeys. |
| Voter origin behind CloudFront and a load balancer | `voter` or `ingress` | No edge, no rate limiting, a self-signed certificate. |
| Verifier and intake tasks on Fargate | `ingress` | One container. No zone redundancy or capacity test. |
| RDS PostgreSQL writer | `postgres` | Single server, no replication or failover. The owner login is a superuser. |
| Separate writer authority | `authority` | Separate server, same host, same generated CA. |
| KMS signing and S3 Object Lock archive worker | `archive` | A key file and a directory on this machine. `worker` is the AWS version and is not runnable locally. |
| Witnesses and guardians in separate custody | `election` volume | All keys co-located. This breaks the trust assumptions on purpose. |
| Publication to independent mirrors | Not started | See the [publication interface](../../publication/README.md). |
| Signed, digest-pinned images and SBOMs | Partly | The base images and the Dockerfile frontend are pinned by digest. The image runs [scripts/install-lean.sh](../../scripts/install-lean.sh) to check the Elan and Lean release archives against their pinned SHA-256 digests before extraction. The image is not signed, has no SBOM, and its Debian packages are not pinned. |

## Development container

[.devcontainer/devcontainer.json](../../.devcontainer/devcontainer.json) builds the `dev` stage of the same [Dockerfile](Dockerfile): the pinned Lean toolchain, Node 24, Make, a C compiler, Python 3, OpenSSL, Chromium and PostgreSQL server binaries. It then runs `make doctor` and `make build web hosted-install browser-install`. `CHROMIUM`, `BROWSER_BIN` and `PG_BINDIR` are preset.

Also untested. Known risks:

- Open a fresh clone or a container volume. Host build output in `.lake/`, `build/` or `node_modules/` belongs to another platform.
- Chromium's sandbox may refuse to start in an unprivileged container. The tests do not pass `--no-sandbox`. Adjust the container's security options locally and do not commit a weaker default.
- Debian 12 ships PostgreSQL 15. The reference run in the hosting guide used 17.
- The five native host toolchains for `make clients` are not included.

## What is untested

- The hosted profile beyond one ballot and a close: the AWS adapters, writer handoff, recovery from the archive and witness checkpoints.
- The development container.
- The image on any architecture other than Linux x86-64.
- The first Linux run of the Format 2 image and browser test is pending. The Compose rehearsals cast from the command line.
