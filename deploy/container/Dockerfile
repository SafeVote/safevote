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
COPY lakefile.toml lake-manifest.json Main.lean ReferenceMain.lean ReconcileMain.lean SafeVote.lean ./
COPY SafeVote ./SafeVote
COPY third_party/lean4-hash ./third_party/lean4-hash
# Build the current verifier and the older service executable separately.
# The signature test driver is not part of this image.
RUN lake build SafeVote safevote safevote-reference
COPY examples/sv2/rehearsal/ ./examples/sv2/rehearsal/
# Replay a signed election before compiling the browser modules.
RUN example=examples/sv2/rehearsal \
 && .lake/build/bin/safevote verify-disposition test \
      "$(cat "$example/definition.txt")" "$(cat "$example/election.txt")" \
      < "$example/record.svt" > /dev/null

# --- Compile and probe the browser reactor with the pinned Node executable ---
FROM ${NODE_IMAGE} AS nodebase
FROM lean AS browser
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=nodebase /usr/local/bin/node /usr/local/bin/node
COPY LICENSE package.json ./
COPY wasm ./wasm
COPY tests/helpers.ts ./tests/helpers.ts
RUN python3 wasm/build.py --fetch --hacl-web \
 && python3 wasm/build.py --draft \
 && python3 wasm/build.py --format2

# --- Browser assets and service packages: `make legacy-web hosted-install` ----------
FROM nodebase AS web
# The same version rule as scripts/doctor.sh.
RUN node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=12)?0:1)'
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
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
COPY --from=lean /src/.lake/build/bin/safevote-reference /app/.lake/build/bin/safevote-reference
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
