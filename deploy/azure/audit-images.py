"""Inspect every image layer before registry publication; never print matches."""
import hashlib
import io
import json
import pathlib
import re
import subprocess
import sys
import tarfile

BASES = [
    "node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8",
    "nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03",
]
RULES = [
    re.compile(rb"-----BEGIN [A-Z ]{0,32}PRIVATE KEY-----(?:\r?\n|\\n)(?:[A-Za-z0-9+/]{32,}={0,2}(?:\r?\n|\\n)){2}"),
    re.compile(rb"AKIA[0-9A-Z]{16}"),
    re.compile(rb"gh[pousr]_[A-Za-z0-9]{30,}"),
    re.compile(rb"github_pat_[A-Za-z0-9_]{40,}"),
]
public = [set() for _ in RULES]
findings = []


def files(archive):
    with tarfile.open(archive) as outer:
        seen = set()
        for manifest in json.load(outer.extractfile("manifest.json")):
            yield "image-config", outer.extractfile(manifest["Config"]).read()
            for layer in manifest["Layers"]:
                if layer in seen:
                    continue
                seen.add(layer)
                with tarfile.open(fileobj=outer.extractfile(layer), mode="r|*") as inner:
                    for item in inner:
                        if not item.isfile():
                            continue
                        stream = inner.extractfile(item)
                        tail = b""
                        while True:
                            block = stream.read(1024 * 1024)
                            if not block:
                                break
                            yield item.name, tail + block
                            tail = block[-4096:]


for base in BASES:
    subprocess.run(["docker", "pull", base], check=True, stdout=subprocess.DEVNULL)
subprocess.run(["docker", "save", "-o", "/tmp/devmind-public.tar", *BASES], check=True)
for _, data in files("/tmp/devmind-public.tar"):
    for i, rule in enumerate(RULES):
        public[i].update(hashlib.sha256(m).digest() for m in rule.findall(data))

for image in sys.argv[1:]:
    config = json.loads(subprocess.check_output(["docker", "inspect", image]))[0]
    for setting in config["Config"].get("Env") or []:
        name, _, value = setting.partition("=")
        if value and re.search(r"PASSWORD|SECRET|TOKEN|CREDENTIAL|DATABASE_URL|MONGODB_URI|REDIS_URL|API_KEY", name, re.I):
            findings.append(("image-config", "credential environment"))
subprocess.run(["docker", "save", "-o", "/tmp/devmind-inspection.tar", *sys.argv[1:]], check=True)
count = 0
for path, data in files("/tmp/devmind-inspection.tar"):
    count += 1
    name = pathlib.PurePosixPath(path).name
    if name == ".env" or (name.startswith(".env.") and not name.endswith("example")) or name in {"api.env", "tunnel.token", ".pgpass", "id_rsa", "id_ed25519"}:
        findings.append((path, "sensitive filename"))
    for i, rule in enumerate(RULES):
        if any(hashlib.sha256(m).digest() not in public[i] for m in rule.findall(data)):
            findings.append((path, "unclassified credential pattern " + str(i)))
for path, reason in sorted(set(findings)):
    print("BLOCKED_ARTIFACT", path, reason)
assert not findings, "Publication blocked; inspect the named artifacts privately."
print("PASS image environments and all saved layers; chunks inspected:", count)
