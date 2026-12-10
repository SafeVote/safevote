# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
#
# SafeVote local rehearsal image. SYNTHETIC DATA ONLY.
#
# The runtime stage is built and rehearsed by .github/workflows/container.yml
# on Linux x86-64. The dev stage has never been built. Every command mirrors
# the Makefile, scripts/doctor.sh and .github/workflows/ci.yml. See README.md
# in this directory.
#
# Build from the repository root:
#   docker build --target poll -f deploy/container/Dockerfile -t safevote-poll:local .
#   docker build --target runtime -f deploy/container/Dockerfile -t safevote-rehearsal:local .
#
# The browser and verifier use the same pinned Lean sources. Compiler
# checkouts and the WASI SDK stay out of the rehearsal runtime.

# Each base image, and the Dockerfile frontend in the first line, is named by
# its release and by its digest, so a tag that moves cannot change what is built.
# The Node image holds the version in .node-version. The packages that apt-get
# installs are not pinned.
ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
ARG DEBIAN_IMAGE=debian:bookworm-20261123-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

# --- Lean toolchain, pinned by the repository's lean-toolchain file ----------
FROM ${DEBIAN_IMAGE} AS elan
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git build-essential zstd \
 && rm -rf /var/lib/apt/lists/*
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

# --- Portable Format 2 reactors, sharing one pinned WASI SDK ------------------
FROM lean AS reactors
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 \
 && rm -rf /var/lib/apt/lists/*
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
COPY remote/fields.ts remote/sqlite.ts ./remote/
COPY remote/control/blank.ts ./remote/control/
COPY remote/format2 ./remote/format2
COPY remote/organizer ./remote/organizer
COPY deploy/package.json deploy/package-lock.json ./deploy/
COPY deploy/postgres ./deploy/postgres
COPY --from=lean /src/.lake/build/bin/safevote ./.lake/build/bin/safevote
# The packager creates a private directory. Make its installed files readable
# by the service user while keeping them writable only by root.
RUN --mount=type=bind,from=reactors,source=/src/build/wasm,target=/app/build/wasm \
    node scripts/build-organizer-review.ts \
 && node scripts/build-voter.ts \
 && node scripts/package-poll.ts /poll \
 && chmod -R a+rX,go-w /poll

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
 && test -r /app/scripts/dev/organizer-review.ts \
 && test -r /app/build/organizer-review/index.html \
 && test -r /app/build/format2-voter/index.html \
 && /app/.lake/build/bin/safevote verify-disposition test \
      "$(cat /example/definition.txt)" "$(cat /example/election.txt)" \
      < /example/record.svt > /dev/null
CMD ["node", "/app/scripts/dev/organizer-review.ts", "--vote", "--postgres"]

# --- Only the older Compose runtime needs the reference CLI and HACL* --------
FROM reactors AS browser
COPY ReferenceMain.lean ReconcileMain.lean SafeVote.lean ./
RUN lake build SafeVote safevote-reference
COPY --from=nodebase /usr/local/bin/node /usr/local/bin/node
COPY package.json ./
COPY tests/helpers.ts ./tests/helpers.ts
RUN python3 wasm/build.py --fetch --hacl-web

# --- Browser assets and service packages: `make legacy-web hosted-install` ----------
FROM webtools AS web
COPY remote/organizer/package.json remote/organizer/package-lock.json remote/organizer/
RUN npm ci --prefix remote/organizer --ignore-scripts --no-audit --no-fund
COPY remote/federation/package.json remote/federation/package-lock.json remote/federation/
RUN npm ci --prefix remote/federation --ignore-scripts --no-audit --no-fund
COPY deploy/package.json deploy/package-lock.json deploy/
RUN npm ci --prefix deploy --ignore-scripts --no-audit --no-fund
COPY . .
# Mount only this build's checked reactor and notices. No SDK or compiler
# checkout is copied into the web stage or shipped in the runtime image.
RUN --mount=type=bind,from=browser,source=/src/build/wasm-hacl,target=/reactor \
    --mount=type=bind,from=browser,source=/src/build/wasm,target=/app/build/wasm \
    node scripts/build-web.ts --wasm-hacl /reactor/safevote.wasm \
      --sha256 "$(cat /reactor/safevote.wasm.sha256)" \
 && node tests/test_integrity.ts --legacy
# Build tools are not needed to run a service. The three service package trees stay.
RUN rm -rf node_modules

# --- Runtime -----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
LABEL org.opencontainers.image.title="SafeVote local rehearsal" \
      org.opencontainers.image.description="Research prototype. Synthetic data only. Not for a real election." \
      org.safevote.data="synthetic-only"
# OpenSSL creates throwaway certificates for the optional hosted profile.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=web /app /app
COPY --from=lean /src/.lake/build/bin/safevote /app/.lake/build/bin/safevote
# Only the old Compose routes still need this separate executable.
COPY --from=browser /src/.lake/build/bin/safevote-reference /app/.lake/build/bin/safevote-reference
# Exercise the runtime executable and Node client against both receipts.
RUN node scripts/verify-example.ts \
 && mkdir -p /data /public /archive && chown node:node /data /public /archive
# Application files stay owned by root and read-only to the service user.
# All state goes to /data. The hosted profile also uses /public for its public
# inputs and /archive for the ballots its stand-in archive retains.
# Run with a read-only root filesystem and a tmpfs /tmp.
USER node
VOLUME ["/data"]
# Checks nothing and succeeds unless SV_HEALTH_PORT names a loopback HTTP port.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "deploy/container/healthcheck.ts"]
CMD ["node", "-e", "console.log('SafeVote rehearsal image. Synthetic data only. See deploy/container/README.md.')"]

# --- Contributor toolchain for .devcontainer ---------------------------------
FROM ${NODE_IMAGE} AS dev
# Make, a C compiler, Python 3 and OpenSSL 3 for `make test`. Chromium for the
# browser tests. PostgreSQL server binaries for `make hosted-test`.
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
