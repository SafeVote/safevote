"""Build the poll and provision images twice from one committed source archive."""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid


ROOT = Path(__file__).resolve().parents[2]
BUILDKIT = "moby/buildkit:v0.35.2@sha256:806a47f64ca083ba5729962932a9a5221cce2caf09948e20e671161835091f0c"
# A repeatable export of the wrong stage must not count as a match.
TARGETS = {
    "poll": ["node", "/app/scripts/dev/organizer-review.ts", "--vote", "--postgres"],
    "provision": ["node", "/app/deploy/postgres/provision-poll.ts"],
}


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return "sha256:" + h.hexdigest()


def inspect_image(layout, target):
    """Check the bytes the OCI manifest addresses, including compressed layers."""
    def blob(desc):
        name = desc["digest"]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", name):
            raise ValueError("invalid OCI digest")
        path = layout / "blobs" / "sha256" / name[7:]
        if path.stat().st_size != desc["size"] or digest(path) != name:
            raise ValueError(f"incorrect OCI blob size or digest for {name}")
        return path

    index = json.loads((layout / "index.json").read_bytes())
    [descriptor] = index["manifests"]
    if descriptor["mediaType"] != "application/vnd.oci.image.manifest.v1+json":
        raise ValueError("expected one OCI image manifest")
    manifest = json.loads(blob(descriptor).read_bytes())
    config = json.loads(blob(manifest["config"]).read_bytes())
    if (config["os"], config["architecture"]) != ("linux", "amd64"):
        raise ValueError("expected linux/amd64")
    if config["config"]["Cmd"] != TARGETS[target]:
        raise ValueError(f"unexpected default command for {target} image")
    if not manifest["layers"] or len(manifest["layers"]) != len(config["rootfs"]["diff_ids"]):
        raise ValueError("incorrect OCI layer count")
    for layer in manifest["layers"]:
        blob(layer)
    return {
        "manifest": descriptor["digest"],
        "config": manifest["config"]["digest"],
        "layers": [layer["digest"] for layer in manifest["layers"]],
    }


def build(folder, archive, epoch):
    name = "safevote-" + uuid.uuid4().hex
    subprocess.run([
        "docker", "buildx", "create", "--driver", "docker-container", "--name", name,
        "--driver-opt", "image=" + BUILDKIT,
    ], check=True)
    try:
        result = {}
        # One fresh builder per round. Only the two targets within that round
        # can reuse the common pollpackage stage and its expensive Wasm build.
        for target in TARGETS:
            with archive.open("rb") as source:
                subprocess.run([
                    "docker", "buildx", "build", "--builder", name, "--platform", "linux/amd64",
                    "--file", "deploy/container/Dockerfile", "--target", target,
                    "--build-arg", f"SOURCE_DATE_EPOCH={epoch}",
                    "--provenance=false", "--sbom=false",
                    "--output", f"type=oci,dest={target},tar=false,rewrite-timestamp=true", "-",
                ], cwd=folder, stdin=source, check=True)
            result[target] = inspect_image(folder / target, target)
            print(folder.name, target, json.dumps(result[target]), flush=True)
        return result
    finally:
        subprocess.run(["docker", "buildx", "rm", name], check=True)


def reproduce(work):
    commit, epoch = subprocess.check_output(
        ["git", "show", "-s", "--format=%H %ct", "HEAD"], cwd=ROOT, text=True,
    ).split()
    archive = work / "source.tar"
    subprocess.run([
        "git", "-c", "tar.umask=0022", "archive", "--format=tar", "-o", archive, commit,
    ], cwd=ROOT, check=True)
    print(f"HEAD {commit}, source {digest(archive)}, epoch {epoch}, builder {BUILDKIT}", flush=True)
    results = []
    for label in ("first", "second"):
        folder = work / label
        folder.mkdir()
        results.append(build(folder, archive, epoch))
    first, second = results
    changed = [target for target in TARGETS if first[target] != second[target]]
    if changed:
        raise ValueError("different OCI images: " + ", ".join(changed))
    print("Both linux/amd64 image manifests, configurations and ordered layers matched.")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        sys.exit("Usage: python3 -IB deploy/container/reproduce.py")
    try:
        with tempfile.TemporaryDirectory(prefix="safevote-images-") as directory:
            reproduce(Path(directory))
    except (OSError, subprocess.CalledProcessError, ValueError, TypeError, KeyError) as error:
        sys.exit(f"Image comparison failed: {error}")
