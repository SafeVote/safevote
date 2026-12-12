# Check a cast ballot from a second device

A voter can use their receipt to ask whether a witnessed election record contains their ballot. The receipt supplies the ballot tracker and revision. The checker downloads the signed evidence and runs its own copy of the Lean verifier. A successful check gives the voter the exact log size and root in which their ballot appeared. [Cast-as-intended specification](11-cast-as-intended.md#112-second-device-inclusion-check)

## Try it locally

Run the following commands from the repository root in one shell with the [development tools](../development.md) installed. The fixture creates one test election and admits a ballot. It gives the service ten minutes to serve up to two checks of that ballot. The local demonstration runs the service and checker as separate processes on the same computer.

```sh
make build
umask 077
export DEVICE_DEMO=$(mktemp -d)
node --input-type=module <<'JS'
import { writeFileSync } from "fs"
import { join } from "path"
import { deviceInclusionFixture } from "./tests/device-inclusion-fixture.ts"

const received = Math.floor(Date.now() / 1000) - 2
const example = deviceInclusionFixture(["second-device"], 600, 2, received)
const save = (name, data) => writeFileSync(join(process.env.DEVICE_DEMO, name), data)
save("packet.bin", example.packet)
save("receipt.query", example.packet.subarray(0, 36))
save("definition.pin", example.pins.definition)
save("election.code", example.pins.election)
JS
PIN=$(cat "$DEVICE_DEMO/definition.pin")
CODE=$(cat "$DEVICE_DEMO/election.code")
DB="$DEVICE_DEMO/evidence.sqlite"
```

Install the signed packet in a private SQLite store. Installation verifies the packet against both election pins. Start the service and read the numeric loopback origin it prints.

```sh
node scripts/dev/serve-device.ts install "$DB" "$PIN" "$CODE" < "$DEVICE_DEMO/packet.bin"
node scripts/dev/serve-device.ts serve "$DB" "$PIN" "$CODE" > "$DEVICE_DEMO/origin" &
DEVICE_PID=$!
until [ -s "$DEVICE_DEMO/origin" ]
do
  kill -0 "$DEVICE_PID" || break
  sleep 0.1
done
ORIGIN=$(cat "$DEVICE_DEMO/origin")
```

Run the checker while the window is open. The query enters through standard input so the tracker stays out of the URL and shell arguments.

```sh
node scripts/dev/check-device.ts "$ORIGIN" "$PIN" "$CODE" < "$DEVICE_DEMO/receipt.query"
```

The checker prints one JSON object. `status` is `present`. `root` and `size` identify the verified checkpoint. `received` gives the intake-signed Unix time in seconds. `window` and `fetches` give the election’s authorized duration and total allowance. In this example the second check can succeed and a third fails. Stop the service with `kill "$DEVICE_PID"`.

The fixture creates both sides of the example. For an independent check, obtain the original definition pin and election code separately through a trusted channel. Construct the 36-byte query from the voter’s own saved receipt. Keep the receipt and query private. The service can associate each request with the tracker it serves. Anyone with the query and local access can spend the allowance. The service charges a released packet even if the checker later rejects it.

## Packet and policy

The checker sends `POST /api/check-inclusion` with media type `application/octet-stream`, a 36-byte body and an explicit matching `Origin`. The body contains 32 raw tracker bytes followed by the revision as an unsigned four-byte big-endian integer. Revisions range from 1 through 256. The checker accepts an explicit numeric HTTP loopback origin, uses a 15-second network deadline and disables redirects. The service returns an uncached binary response. [Checker](../../scripts/dev/check-device.ts), [lookup service](../../remote/format2/device-server.ts)

| Response field in wire order | Encoding and bounds |
| --- | --- |
| Receipt locator | Exact 36 bytes from the request |
| Signed intake acknowledgement | Four-byte unsigned big-endian byte length, then 1 through 1,048,576 bytes of the canonical `received` statement and signature |
| Witnessed admission history | Four-byte unsigned big-endian byte length, then 1 through 16,777,216 bytes of the `SVA1` record |

The packet ends after the history. Its maximum size is 17,825,836 bytes. The checker compares the complete locator before invoking Lean. Lean verifies the admission history under both election pins, locates the tracker and revision, and verifies that the locked intake key signed the receipt time for this tracker. It checks that time against the voting hours in effect for the ballot. [Lean packet reader and verifier](../../SafeVote/Format2/DeviceInclusion.lean)

This opt-in test profile accepts `second-device` alone or together with `draft-check` in either order. The locked definition sets a window of 1 through 86,400 seconds and an allowance of 1 through 64 downloads per tracker. Later definitions must preserve the check methods, terms and mismatch threshold. Ordinary admission verification continues to return `class.unsupported` for these second-device definitions. The standard voter rehearsal uses its existing draft-check profile. [Definition rules](../../SafeVote/Format2/DefinitionRules.lean)

## What the result establishes

The signed checkpoint establishes inclusion in that particular pre-close history. Deciding whether the ballot counted requires the signed final record. Establishing that the checkpoint is current requires independent evidence of the latest head. The receipt time comes from the intake signer. The accuracy of that clock and the independence of the witnesses remain trust assumptions. The checker reads encrypted ballots. Its result contains only the checkpoint and download terms listed above. [Receipt checker](../../ui/receipt/README.md), [trust model](13-trust.md)

The service allows downloads from the signed receipt time up to the exclusive endpoint `received + window`. It records the greatest time seen for the tracker and the number of downloads used. A clock reading below the stored time blocks release. SQLite commits the decision before sending the packet, so an interrupted transfer can consume a download. Competing requests share the same allowance across a restart. Preserving that guarantee requires the operator to protect the database against replacement or restoration from an older copy. A failed lookup leaves the reason for nondelivery unknown. [Fetch decision and proofs](../../SafeVote/Format2/FetchBudget.lean), [durable store](../../remote/format2/device-store.ts)

## Run the tests

```sh
make device-inclusion-test
```

The tests exercise the policy limits, forged intake and witness signatures, wrong pins and revision, truncated framing, clock rollback, restart and the race for the last permitted download. The transport controls cover changed query bytes, redirects, oversized responses and stalled transfers. The service test runs the local install, serve and check path. [Verifier cases](../../tests/test_device_inclusion.ts), [store cases](../../tests/test_device_store.ts), [transport cases](../../tests/test_check_device.ts), [service test](../../tests/test_device_service.ts)
