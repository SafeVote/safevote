# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
#
# SafeVote local rehearsal image. SYNTHETIC DATA ONLY.
#
# The poll uses a guarded writer login. The one-shot provision target
# installs the schema and grants from a separate owner connection.
#
# Build from the repository root:
#   docker build --target poll -f deploy/container/Dockerfile -t safevote-poll:local .
#   docker build --target provision -f deploy/container/Dockerfile -t safevote-provision:local .
#
# The browser and verifier use the same pinned Lean sources. Compiler
# checkouts and the WASI SDK stay out of the rehearsal runtime.

# Each base image, and the Dockerfile frontend in the first line, is named by
# its release and by its digest, so a tag that moves cannot change what is built.
# The Node image holds the version in .node-version. Only the development
# container uses the live Debian repositories.
ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
ARG DEBIAN_IMAGE=debian:bookworm-20261123-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

# --- Lean toolchain, pinned by the repository's lean-toolchain file ----------
FROM ${DEBIAN_IMAGE} AS elan
RUN --mount=type=bind,source=deploy/container/install-build-deps.sh,target=/build-deps.sh \
    sh /build-deps.sh ca-certificates curl git build-essential zstd
ENV ELAN_HOME=/opt/elan
ENV PATH=/opt/elan/bin:$PATH
WORKDIR /src
COPY lean-toolchain lean-toolchain.sha256 ./
COPY scripts/install-lean.sh ./scripts/install-lean.sh
RUN ./scripts/install-lean.sh

# --- Verifier executable ----------------------------------------------------
FROM elan AS lean
COPY lakefile.toml lake-manifest.json Main.lean ./
COPY SafeVote ./SafeVote
COPY third_party/lean4-hash ./third_party/lean4-hash
RUN lake build safevote
COPY examples/sv2/rehearsal/ ./examples/sv2/rehearsal/
# Replay a signed election before compiling the browser modules.
RUN example=examples/sv2/rehearsal \
 && .lake/build/bin/safevote verify-disposition test \
      "$(cat "$example/definition.txt")" "$(cat "$example/election.txt")" \
      < "$example/record.svt" > /dev/null

# --- Format 2 reactors, sharing pinned HACL* and WASI SDK inputs ------------------
FROM lean AS reactors
RUN --mount=type=bind,source=deploy/container/install-build-deps.sh,target=/build-deps.sh \
    sh /build-deps.sh python3
COPY LICENSE ./
COPY wasm ./wasm
RUN python3 wasm/build.py --fetch --format2 \
 && python3 wasm/build.py --draft

# --- Locked browser build tools ---------------------------------------------
FROM ${NODE_IMAGE} AS nodebase
FROM nodebase AS webtools
# The same version rule as scripts/doctor.sh.
RUN node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=12)?0:1)'
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# --- Local PostgreSQL poll: the same files as `make package-poll` -------------
FROM webtools AS pollpackage
COPY LICENSE tsconfig.json ./
COPY scripts ./scripts
COPY clients/typescript ./clients/typescript
COPY wasm ./wasm
COPY ui ./ui
COPY remote/fields.ts remote/private-folder.ts remote/sqlite.ts ./remote/
COPY remote/format2 ./remote/format2
COPY remote/organizer ./remote/organizer
COPY deploy/package.json deploy/package-lock.json ./deploy/
COPY deploy/postgres ./deploy/postgres
COPY --from=lean /src/.lake/build/bin/safevote ./.lake/build/bin/safevote
# The packager creates a private directory. Make its installed files readable
# by the service user while keeping them writable only by root.
RUN --mount=type=bind,from=reactors,source=/src/build/wasm,target=/app/build/wasm \
    node scripts/build-organizer-review.ts \
 && node scripts/package-poll.ts /poll \
 && chmod -R a+rX,go-w /poll

# --- One-shot schema setup with the same locked pg dependency as the poll ----
FROM nodebase AS provision
LABEL org.opencontainers.image.title="SafeVote local Format 2 PostgreSQL setup" \
      org.opencontainers.image.description="Research prototype. Synthetic data only. Not for a real election." \
      org.safevote.data="synthetic-only"
WORKDIR /app
COPY --from=pollpackage /poll/LICENSE /poll/package.json ./
COPY --from=pollpackage /poll/deploy/package.json ./deploy/
COPY --from=pollpackage /poll/deploy/node_modules ./deploy/node_modules
COPY --from=pollpackage /poll/deploy/postgres/format2.ts /poll/deploy/postgres/poll-config.ts ./deploy/postgres/
# The PostgreSQL adapter imports the recording coordinator at module load.
COPY --from=pollpackage /poll/remote/fields.ts ./remote/
COPY --from=pollpackage /poll/remote/format2/coordinator.ts /poll/remote/format2/recording.ts /poll/remote/format2/recording-attempt.ts \
    /poll/remote/format2/close-custody.ts /poll/remote/format2/close-dispatch.ts /poll/remote/format2/recorder-close.ts \
    /poll/remote/format2/retained-store.ts /poll/remote/format2/count-signer-client.ts \
    /poll/remote/format2/custody-dispatch.ts /poll/remote/format2/reservation-custody.ts /poll/remote/format2/recover-ack.ts /poll/remote/format2/recover-clock.ts \
    /poll/remote/format2/finalize.ts /poll/remote/format2/count-stream.ts \
    /poll/remote/format2/close.ts /poll/remote/format2/sum.ts ./remote/format2/
# Only this image receives the owner command and migration.
COPY --from=pollpackage /app/deploy/postgres/002_format2.sql /app/deploy/postgres/provision-poll.ts ./deploy/postgres/
USER node
RUN test ! -w /app && test -r deploy/postgres/002_format2.sql \
 && test -r deploy/postgres/provision-poll.ts \
 && cd deploy && node --input-type=module -e 'import { Pool } from "pg"; import "./postgres/format2.ts"; import "./postgres/poll-config.ts"'
CMD ["node", "/app/deploy/postgres/provision-poll.ts"]

# --- Interactive poll with a private working directory -----------------------
FROM nodebase AS poll
LABEL org.opencontainers.image.title="SafeVote local Format 2 PostgreSQL poll" \
      org.opencontainers.image.description="Research prototype. Synthetic data only. Not for a real election." \
      org.safevote.data="synthetic-only"
COPY --from=pollpackage /poll/ /app/
RUN install -d -m 0700 -o node -g node /data
WORKDIR /data
USER node
# Exercise the packaged CLI as the service user without shipping test records.
RUN --mount=type=bind,from=lean,source=/src/examples/sv2/rehearsal,target=/example \
    test -w /data && test ! -w /app \
 && test -r /app/scripts/dev/organizer-review.ts && test -r /app/deploy/postgres/replay-poll.ts && test -r /app/deploy/postgres/acknowledge-recording.ts && test -r /app/deploy/postgres/repair-clock.ts \
 && test ! -e /app/remote/format2/device-retained-child.ts && test ! -e /app/remote/format2/device-vault.ts \
 && test ! -e /app/remote/format2/store.ts && test ! -e /app/scripts/dev/sqlite-poll.ts \
 && node --input-type=module -e 'import "/app/scripts/dev/poll.ts"; import "/app/deploy/postgres/poll-store.ts"; import "/app/scripts/replay-poll.ts"' \
 && test -r /app/build/organizer-review/index.html \
 && test -r /app/build/format2-voter/index.html \
 && /app/.lake/build/bin/safevote verify-disposition test \
      "$(cat /example/definition.txt)" "$(cat /example/election.txt)" \
      < /example/record.svt > /dev/null
CMD ["node", "/app/scripts/dev/organizer-review.ts", "--vote", "--postgres"]

# --- Contributor toolchain for .devcontainer ---------------------------------
FROM ${NODE_IMAGE} AS dev
# Make, a C compiler, Python 3 and OpenSSL 3 for `make test`. Chromium for the
# browser tests. PostgreSQL server binaries for `make hosted-format2-test`.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git make build-essential python3 openssl chromium postgresql \
 && rm -rf /var/lib/apt/lists/*
COPY --from=elan --chown=node:node /opt/elan /opt/elan
ENV ELAN_HOME=/opt/elan
ENV PATH=/opt/elan/bin:$PATH
ENV CHROMIUM=/usr/bin/chromium
ENV BROWSER_BIN=/usr/bin/chromium
# Debian 12 packages PostgreSQL 15. The reference run in docs/hosting.md used 17.
ENV PG_BINDIR=/usr/lib/postgresql/15/bin
USER node
