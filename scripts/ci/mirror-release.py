#!/usr/bin/env python3
"""Mirror a GitHub Release to the OSCA cloud (S3 + WebDAV) and add a prominent
download block to the release body.

Pre-releases (MIRROR_PRERELEASE=true) are uploaded for storage but never get
the public share block. Launcher icon preview images (icon-*.png) are never
uploaded to OSCA.

Invoked by .github/workflows/mirror-release.yml after a release is published (or
by hand via workflow_dispatch with a tag). All credentials come from the
environment (GitHub Actions secrets); nothing is committed to the repo.

Configuration (GitHub repository settings):
  Secrets (encrypted):        OSCA_ACCESS_KEY_ID, OSCA_SECRET_ACCESS_KEY
                              OSCA_WEBDAV_USER, OSCA_WEBDAV_PASSWORD   (optional)
  Variables (plain, no secret): OSCA_S3_ENDPOINT, OSCA_S3_BUCKET,
                              OSCA_S3_REGION (optional), OSCA_S3_PUBLIC_BASE,
                              OSCA_WEBDAV_URL, OSCA_WEBDAV_PUBLIC_BASE,
                              OSCA_PATH_PREFIX (optional, default "releases")

CLI:
  python3 scripts/ci/mirror-release.py v2.3.0   # mirror + update notes
  MIRROR_DRY_RUN=1 python3 ... v2.3.0           # print planned actions only
  python3 scripts/ci/mirror-release.py --self-test
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:  # keep Chinese/emoji output from crashing a cp936 console
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BEGIN = "<!-- OSCA-MIRROR-BEGIN -->"
END = "<!-- OSCA-MIRROR-END -->"
REMOTE_S3 = "osca"
REMOTE_DAV = "oscadav"
DEFAULT_S3_ENDPOINT = "https://fgws3-ocloud.ihep.ac.cn"
DEFAULT_S3_BUCKET = "20927-ohsidian"
DEFAULT_S3_REGION = "us-east-1"
ICON_IMAGE_RE = re.compile(r"^icon-.*\.png$", re.IGNORECASE)
TAG_RE = re.compile(
    r"^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
    r"(-rc\.([1-9]|[1-8][0-9]|9[0-8]))?$")


def env(name, default=""):
    return (os.environ.get(name) or default).strip()


def is_icon_image(name):
    return bool(ICON_IMAGE_RE.match(name))


def is_valid_tag(tag):
    return bool(TAG_RE.fullmatch(tag))


def select_upload_assets(assets):
    """Return (uploadable files, skipped icon preview images)."""
    files = sorted(p for p in assets.iterdir() if p.is_file())
    kept = [p for p in files if not is_icon_image(p.name)]
    skipped = [p for p in files if is_icon_image(p.name)]
    return kept, skipped


def upload_assets(assets, prefix, s3_cfg, dav_cfg, dry_run, s3_acl=""):
    """Upload every release asset to each configured remote. Returns the set of
    protocol names that completed successfully."""
    ok = set()
    files, icon_images = select_upload_assets(assets)
    if icon_images:
        print(f"mirror: excluding {len(icon_images)} icon preview image(s)", flush=True)
    if not files:
        print("mirror: no assets to upload", file=sys.stderr)
        return ok

    targets = []
    if s3_cfg:
        targets.append(("s3", REMOTE_S3, f"{s3_cfg['bucket']}/{prefix}"))
    if dav_cfg:
        targets.append(("webdav", REMOTE_DAV, prefix))

    print(f"mirror: {len(files)} asset(s), targets={[t[0] for t in targets]}", flush=True)
    for f0 in files:
        print(f"mirror:   {f0.name}  {f0.stat().st_size / 1048576:.1f} MiB", flush=True)

    if dry_run:
        for proto, remote, remote_dir in targets:
            for f in files:
                print(f"[dry-run] {remote}:{remote_dir.rstrip('/')}/{f.name}")
            ok.add(proto)
        return ok

    with tempfile.TemporaryDirectory() as tmp:
        cfg = Path(tmp) / "rclone.conf"
        lines = []
        if s3_cfg:
            lines += [
                f"[{REMOTE_S3}]",
                "type = s3",
                "provider = Other",
                f"access_key_id = {s3_cfg['access_key_id']}",
                f"secret_access_key = {s3_cfg['secret_access_key']}",
                f"endpoint = {s3_cfg['endpoint']}",
                f"region = {s3_cfg['region']}",
                "force_path_style = true",
                "",
            ]
        if dav_cfg:
            obscured = subprocess.run(
                ["rclone", "obscure", "-"],
                input=dav_cfg["password"] + "\n",
                check=True, capture_output=True, text=True).stdout.strip()
            lines += [
                f"[{REMOTE_DAV}]",
                "type = webdav",
                "vendor = other",
                f"url = {dav_cfg['url']}",
                f"user = {dav_cfg['user']}",
                f"pass = {obscured}",
                "",
            ]
        cfg.write_text("\n".join(lines), encoding="utf-8")
        child_env = dict(os.environ, RCLONE_CONFIG=str(cfg))
        child_env.pop("OSCA_SECRET_ACCESS_KEY", None)
        child_env.pop("OSCA_WEBDAV_PASSWORD", None)

        for proto, remote, remote_dir in targets:
            if proto == "s3":
                print("mirror: preflight s3 (bucket listing)...", flush=True)
                try:
                    probe = subprocess.run(
                        ["rclone", "lsd", f"{remote}:{s3_cfg['bucket']}"],
                        env=child_env, capture_output=True, text=True, timeout=120)
                except subprocess.TimeoutExpired:
                    print("mirror: PREFLIGHT TIMEOUT: gateway unreachable from this runner "
                          "(120s)", file=sys.stderr, flush=True)
                    continue
                if probe.returncode == 0:
                    print("mirror: preflight s3 OK", flush=True)
                if probe.returncode != 0:
                    hint = probe.stderr.strip()[-500:]
                    print(f"mirror: PREFLIGHT FAILED for s3 ({remote}:{remote_dir}): {hint}\n"
                          "  -> OSCA_ACCESS_KEY_ID / OSCA_SECRET_ACCESS_KEY are not accepted "
                          "by the gateway; copy AccessKeyId/SecretKey from the OSCA console "
                          "(密钥管理) and put them in repository Secrets.\n"
                          "  -> Gateway default: https://fgws3-ocloud.ihep.ac.cn, region us-east-1, "
                          "path-style (an anonymous request to this host returns 403 InvalidAccessKeyId).",
                          file=sys.stderr)
                    continue
            existing = set()
            try:
                lsf = subprocess.run(
                    ["rclone", "lsf", f"{remote}:{remote_dir.rstrip('/')}"],
                    env=child_env, capture_output=True, text=True, timeout=120)
                if lsf.returncode == 0:
                    existing = {line.strip().rstrip("/") for line in lsf.stdout.splitlines()
                                if line.strip()}
            except subprocess.TimeoutExpired:
                print("mirror: WARNING object pre-check timed out; uploading all files",
                      file=sys.stderr, flush=True)
            print(f"mirror: {len(existing)} object(s) already at "
                  f"{remote}:{remote_dir.rstrip('/')}", flush=True)
            skipped = 0
            good = True
            for idx, f in enumerate(files, 1):
                size_mib = f.stat().st_size / 1048576
                # .app and checksum files may be replaced by a repair (e.g. the
                # first v2.4.0 container was unsigned); always upload them so
                # OSCA converges on the current signed container. HAPs remain
                # write-once.
                if (f.name in existing
                        and f.name not in {"SHA256SUMS.txt", "MD5SUMS.txt"}
                        and not f.name.endswith(".app")):
                    print(f"mirror: skip {f.name} (already uploaded)", flush=True)
                    skipped += 1
                    continue
                print(f"mirror: uploading {f.name} ({idx}/{len(files)}, {size_mib:.1f} MiB) "
                      f"-> {remote}:{remote_dir}/", flush=True)
                cmd = ["rclone", "copyto", str(f), f"{remote}:{remote_dir.rstrip('/')}/{f.name}",
                       "--retries", "3", "--low-level-retries", "3",
                       "--stats", "15s", "--stats-one-line"]
                if proto == "s3" and s3_acl:
                    cmd += ["--s3-acl", s3_acl]
                # Do not capture: rclone writes transfer stats to stderr and the
                # Actions log shows them live (a 130 MiB HAP must not look hung).
                try:
                    proc = subprocess.run(cmd, env=child_env, timeout=1800)
                except subprocess.TimeoutExpired:
                    good = False
                    print(f"mirror: {proto} upload timed out after 30min for {f.name}",
                          file=sys.stderr, flush=True)
                    break
                if proc.returncode != 0:
                    good = False
                    print(f"mirror: {proto} upload failed for {f.name} (exit {proc.returncode})",
                          file=sys.stderr, flush=True)
                    break
                print(f"mirror: uploaded {f.name}", flush=True)
            if dry_run:
                ok.add(proto)
            elif good:
                ok.add(proto)
                print(f"mirror: {proto} uploaded {len(files) - skipped} file(s), "
                      f"skipped {skipped} existing, under {remote_dir}/", flush=True)
    return ok


def public_reachable(url, timeout=20):
    """Anonymous GET (1 byte) - does a normal user actually get the file?"""
    import urllib.error
    import urllib.request
    req = urllib.request.Request(url, method="GET", headers={"Range": "bytes=0-0",
                                                            "User-Agent": "ohsidian-mirror/1"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= resp.status < 300, f"HTTP {resp.status}"
    except urllib.error.HTTPError as e:
        return False, f"HTTP {e.code}"
    except Exception as e:  # noqa: BLE001 - network errors are just detail text
        return False, str(e)[:160]


def build_share_block(share_url, prefix, code="", share_root=""):
    """OSCA public share page (created once in the web console): the stable way
    to expose files, because anonymous S3 reads are not supported.

    `share_root` is the folder the share was created for (e.g. "releases"); the
    block then shows the version folder RELATIVE to the share root, which is
    what the user actually sees after entering the extraction code."""
    lines = [
        BEGIN,
        "> [!TIP]",
        "> **⚡ 国内加速下载（OSCA 联盟云）**",
        ">",
        f"> <a href=\"{share_url}\" target=\"_blank\" rel=\"noopener noreferrer\">打开 OSCA 分享页</a>",
        ">",
    ]
    if code:
        lines.append(f"> - 提取码：{code}")
    shown = prefix
    root = share_root.strip("/")
    if root and prefix.startswith(root + "/"):
        shown = prefix[len(root) + 1:]
    lines += [
        f"> - 下载目录：{shown}/",
        ">",
        "> HAP 与上方 GitHub Release 一致；本地安装 APP 在 OSCA 为解压后的 .app。",
        "> GitHub 附件为 .app.zip；校验文件以 OSCA 目录内实际文件为准。",
        END,
    ]
    return "\n".join(lines)


def with_mirror_block(body, block):
    """Put the mirror section at the END of the release body and replace any
    previous copy wherever it was."""
    if BEGIN in body and END in body:
        head, _, rest = body.partition(BEGIN)
        _, _, tail = rest.partition(END)
        body = (head.rstrip() + "\n" + tail.lstrip("\n")).strip("\n")
    if not block:
        return body
    if not body.strip():
        return block
    return body.rstrip() + "\n\n" + block


def gh(*args, dry_run=False, capture=True):
    if dry_run:
        print("[dry-run] gh " + " ".join(args))
        return ""
    proc = subprocess.run(["gh", *args], capture_output=capture, text=True)
    if proc.returncode != 0:
        raise SystemExit(f"gh {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc.stdout


def self_test():
    """Pure-logic test so this file can be checked without credentials/network."""
    block = build_share_block("https://user-ocloud.ihep.ac.cn/share/abc",
                              "releases/v9.9.9", "663699", "releases")
    assert BEGIN in block and END in block, "markers missing"
    assert "⚡ 国内加速下载" in block, "heading missing"
    assert '<a href="https://user-ocloud.ihep.ac.cn/share/abc" target="_blank" ' \
           'rel="noopener noreferrer">打开 OSCA 分享页</a>' in block, "share link missing"
    assert "新标签页" not in block, "do not add a new-tab label"
    assert "`" not in block, "OSCA content must be plain text without inline code markers"
    assert "</a>\n>\n> - 提取码：663699" in block, "HTML link must end before Markdown content"
    assert "> - 下载目录：v9.9.9/" in block, "share root must be stripped from the shown path"
    body1 = with_mirror_block("# v9\n\nhello\n", block)
    assert body1.startswith("# v9"), "block must NOT be prepended"
    assert body1.rstrip().endswith(END), "block must be appended at the end"
    body2 = with_mirror_block(body1, block)
    assert body2.count(BEGIN) == 1 and body2.count("⚡ 国内加速下载") == 1, "not idempotent"
    assert BEGIN not in with_mirror_block(body1, ""), "empty block must remove the old one"
    assert with_mirror_block("# v9\n", "") == "# v9\n", "empty block must be a no-op"
    assert is_icon_image("icon-ohsidian.png"), "icon preview must be excluded"
    assert is_icon_image("icon-obsidian.png"), "icon preview must be excluded"
    assert not is_icon_image("OHSidian-v9-hap.hap"), "HAP must be mirrored"
    assert not is_icon_image("SHA256SUMS.txt"), "checksum must be mirrored"
    assert is_valid_tag("v2.3.0"), "stable tag must be accepted"
    assert is_valid_tag("v2.4.0-rc.2"), "RC tag must be accepted"
    assert not is_valid_tag("v2.4.0-rc.99"), "RC 99 must be rejected"
    assert not is_valid_tag("../../evil"), "path traversal tag must be rejected"
    print("mirror-release self-test: OK")


def main(argv):
    if "--self-test" in argv:
        self_test()
        return 0
    tags = [a for a in argv[1:] if not a.startswith("-")]
    if not tags:
        print("usage: mirror-release.py <tag> | --self-test", file=sys.stderr)
        return 2
    tag = tags[0]
    if not is_valid_tag(tag):
        print(f"mirror: invalid release tag: {tag}", file=sys.stderr)
        return 2
    dry_run = env("MIRROR_DRY_RUN") == "1"
    assets_dir = Path(env("ASSETS_DIR", "assets"))
    if not dry_run and not assets_dir.is_dir():
        print(f"mirror: assets dir not found: {assets_dir}", file=sys.stderr)
        return 2

    prefix_root = env("OSCA_PATH_PREFIX", "releases").strip("/")
    prefix = f"{prefix_root}/{tag}"
    access = env("OSCA_ACCESS_KEY_ID")
    secret = env("OSCA_SECRET_ACCESS_KEY")
    s3_endpoint = env("OSCA_S3_ENDPOINT", DEFAULT_S3_ENDPOINT)
    s3_bucket = env("OSCA_S3_BUCKET", DEFAULT_S3_BUCKET)
    s3_region = env("OSCA_S3_REGION", DEFAULT_S3_REGION)
    s3_acl = env("OSCA_S3_ACL")

    s3_cfg = None
    if s3_endpoint and s3_bucket and access and secret:
        s3_cfg = {
            "endpoint": s3_endpoint,
            "bucket": s3_bucket,
            "region": s3_region,
            "access_key_id": access,
            "secret_access_key": secret,
        }
    dav_cfg = None
    if env("OSCA_WEBDAV_URL"):
        dav_cfg = {
            "url": env("OSCA_WEBDAV_URL"),
            "user": env("OSCA_WEBDAV_USER", access),
            "password": env("OSCA_WEBDAV_PASSWORD", secret),
        }
        if not dav_cfg["user"] or not dav_cfg["password"]:
            print("mirror: WebDAV URL set but user/password missing", file=sys.stderr)
            dav_cfg = None

    if not s3_cfg and not dav_cfg:
        print("mirror: no OSCA remote configured (set OSCA_S3_* / OSCA_WEBDAV_URL); skipping")
        return 0

    if not dry_run and not shutil.which("rclone"):
        print("mirror: rclone not installed", file=sys.stderr)
        return 2

    ok = upload_assets(assets_dir, prefix, s3_cfg, dav_cfg, dry_run, s3_acl) \
        if assets_dir.is_dir() else set()

    # A pre-release is stored in OSCA but must not advertise a public link on
    # its GitHub Release page. Remove an old block too, in case a release was
    # previously mirrored as stable.
    if env("MIRROR_PRERELEASE").lower() == "true":
        print("mirror: pre-release: stored in OSCA, public share block suppressed",
              flush=True)
        if not dry_run:
            body = gh("release", "view", tag, "--json", "body", "--jq", ".body")
            if body and BEGIN in body:
                new_body = with_mirror_block(body, "")
                with tempfile.NamedTemporaryFile("w", encoding="utf-8",
                                                 suffix=".md", delete=False) as fh:
                    fh.write(new_body)
                    notes = fh.name
                try:
                    gh("release", "edit", tag, "--notes-file", notes)
                finally:
                    os.unlink(notes)
                print("mirror: removed stale OSCA link block from pre-release notes")
        return 0 if ok else 1

    # OSCA does not allow anonymous S3 reads and shares cannot be created with
    # AK/SK, so the advertised link is the public share page created once in the
    # web console. Direct/presigned links are intentionally not shown.
    block = ""
    share_url = env("OSCA_SHARE_URL")
    share_code = env("OSCA_SHARE_PASSWORD") or env("OSCA_SHARE_CODE")
    share_root = env("OSCA_SHARE_ROOT", "releases")
    if share_url and "s3" not in ok:
        print("mirror: WARNING share page skipped: the S3 upload did not succeed",
              file=sys.stderr)
        share_url = ""
    elif share_url and not dry_run and env("OSCA_SKIP_PUBLIC_CHECK") != "1":
        reachable, detail = public_reachable(share_url)
        if not reachable:
            print(f"mirror: WARNING share page not reachable ({detail}): {share_url}\n"
                  "  -> re-copy the share URL from the OSCA console; body unchanged.",
                  file=sys.stderr)
            share_url = ""
    if share_url:
        block = build_share_block(share_url, prefix, share_code, share_root)
    if not block:
        print("mirror: OSCA_SHARE_URL not configured (or the share check failed); "
              "release body unchanged")
        return 0 if ok else 1

    if dry_run:
        print("[dry-run] release body block:\n" + block)
        return 0
    body = gh("release", "view", tag, "--json", "body", "--jq", ".body")
    new_body = with_mirror_block(body or "", block)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".md", delete=False) as fh:
        fh.write(new_body)
        notes = fh.name
    try:
        gh("release", "edit", tag, "--notes-file", notes)
    finally:
        os.unlink(notes)
    print(f"mirror: release {tag} notes updated (protocols: {', '.join(sorted(ok)) or 'none'})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
