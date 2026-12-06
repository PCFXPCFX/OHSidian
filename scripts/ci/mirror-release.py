#!/usr/bin/env python3
"""Mirror a GitHub Release to the OSCA cloud (S3 + WebDAV) and add a prominent
download block to the release body.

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

import datetime
import hashlib
import hmac
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote, urlsplit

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


def env(name, default=""):
    return (os.environ.get(name) or default).strip()


def join_url(base, prefix, name=""):
    parts = [base.rstrip("/")]
    if prefix:
        parts.append(prefix.strip("/"))
    if name:
        parts.append(name)
    return "/".join(parts) + ("/" if not name else "")


def upload_assets(assets, prefix, s3_cfg, dav_cfg, dry_run, s3_acl=""):
    """Upload every release asset to each configured remote. Returns the set of
    protocol names that completed successfully."""
    ok = set()
    files = sorted(p for p in assets.iterdir() if p.is_file())
    if not files:
        print("mirror: no assets to upload", file=sys.stderr)
        return ok

    targets = []
    if s3_cfg:
        targets.append(("s3", REMOTE_S3, f"{s3_cfg['bucket']}/{prefix}"))
    if dav_cfg:
        targets.append(("webdav", REMOTE_DAV, prefix))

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
                ["rclone", "obscure", dav_cfg["password"]],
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
                probe = subprocess.run(
                    ["rclone", "lsd", f"{remote}:{s3_cfg['bucket']}"],
                    env=child_env, capture_output=True, text=True)
                if probe.returncode != 0:
                    hint = probe.stderr.strip()[-500:]
                    print(f"mirror: PREFLIGHT FAILED for s3 ({remote}:{remote_dir}): {hint}\n"
                          "  -> OSCA_S3_ACCESS_KEY_ID / OSCA_S3_SECRET_ACCESS_KEY are not accepted "
                          "by the gateway; copy AccessKeyId/SecretKey from the OSCA console "
                          "(密钥管理) and put them in repository Secrets.\n"
                          "  -> Gateway default: https://fgws3-ocloud.ihep.ac.cn, region us-east-1, "
                          "path-style (an anonymous request to this host returns 403 InvalidAccessKeyId).",
                          file=sys.stderr)
                    continue
            good = True
            for f in files:
                cmd = ["rclone", "copyto", str(f), f"{remote}:{remote_dir.rstrip('/')}/{f.name}",
                       "--immutable", "--retries", "3", "--low-level-retries", "3"]
                if proto == "s3" and s3_acl:
                    cmd += ["--s3-acl", s3_acl]
                proc = subprocess.run(cmd, env=child_env, capture_output=True, text=True)
                if proc.returncode != 0:
                    good = False
                    print(f"mirror: {proto} upload failed for {f.name}: "
                          f"{proc.stderr.strip()[-400:]}", file=sys.stderr)
                    break
            if dry_run:
                ok.add(proto)
            elif good:
                ok.add(proto)
                print(f"mirror: {proto} uploaded {len(files)} file(s) under {remote_dir}/")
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


def presign_get_url(endpoint, bucket, key, access, secret, region, expires):
    """SigV4 presigned GET (OSCA accepts this; the gateway caps X-Amz-Expires at
    604800 = 7 days and rejects larger values with HTTP 400)."""
    u = urlsplit(endpoint)
    host = u.netloc
    base = u.path.rstrip("/")
    path = f"{base}/{bucket}/{quote(key, safe='/')}"
    now = datetime.datetime.now(datetime.timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    day = now.strftime("%Y%m%d")
    scope = f"{day}/{region}/s3/aws4_request"
    q = [
        ("X-Amz-Algorithm", "AWS4-HMAC-SHA256"),
        ("X-Amz-Credential", f"{access}/{scope}"),
        ("X-Amz-Date", amz_date),
        ("X-Amz-Expires", str(expires)),
        ("X-Amz-SignedHeaders", "host"),
    ]
    q.sort()
    cq = "&".join(f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}" for k, v in q)
    canon = f"GET\n{path}\n{cq}\nhost:{host}\n\nhost\nUNSIGNED-PAYLOAD"
    creq = ("AWS4-HMAC-SHA256\n" + amz_date + "\n" + scope + "\n" +
            hashlib.sha256(canon.encode()).hexdigest())
    k = hmac.new(("AWS4" + secret).encode(), day.encode(), hashlib.sha256).digest()
    for part in (region, "s3", "aws4_request"):
        k = hmac.new(k, part.encode(), hashlib.sha256).digest()
    sig = hmac.new(k, creq.encode(), hashlib.sha256).hexdigest()
    return f"{u.scheme}://{host}{path}?{cq}&X-Amz-Signature={sig}"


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
        f"> [打开 OSCA 分享页]({share_url})",
    ]
    if code:
        lines.append(f"> 提取码：`{code}`")
    shown = prefix
    root = share_root.strip("/")
    if root and prefix.startswith(root + "/"):
        shown = prefix[len(root) + 1:]
    lines += [
        f"> 进入 `{shown}/` 下载对应文件，内容与下方 GitHub Release 完全一致。",
        END,
    ]
    return "\n".join(lines)


def build_presign_block(pairs, expires_at, prefix):
    """Presigned direct links: automatic, but SigV4 caps expiry at 7 days."""
    lines = [
        BEGIN,
        "> [!TIP]",
        "> **⚡ 国内加速下载（OSCA 联盟云 · 预签名直链）**",
        ">",
        f"> 直链有效期至 `{expires_at.strftime('%Y-%m-%d %H:%M')} UTC`；过期后重新运行 "
        "mirror-release 即可刷新。",
        END,
        "",
        "**直链**",
        "",
    ]
    lines += [f"- [{name}]({url})" for name, url in pairs]
    return "\n".join(lines)


def build_combined_block(share_url, code, prefix, share_root, pairs, expires_at):
    """Best of both: a stable browsable share page (long-term) plus direct
    presigned links (refreshed by the weekly workflow)."""
    shown = prefix
    root = share_root.strip("/")
    if root and prefix.startswith(root + "/"):
        shown = prefix[len(root) + 1:]
    lines = [
        BEGIN,
        "> [!TIP]",
        "> **⚡ 国内加速下载（OSCA 联盟云）**",
        ">",
        f"> 稳定分享页：[打开 OSCA 分享页]({share_url})" + (f"　提取码：`{code}`" if code else ""),
        f"> 进入 `{shown}/` 浏览全部文件。",
        END,
    ]
    if pairs:
        lines += ["", f"**直链**（有效期至 `{expires_at.strftime('%Y-%m-%d %H:%M')} UTC`，每周自动刷新）", ""]
        lines += [f"- [{name}]({url})" for name, url in pairs]
    return "\n".join(lines)


def build_mirror_block(prefix, links, assets):
    """links: {'s3': public_base_or_empty, 'webdav': ...}; assets: filenames."""
    rows = []
    if links.get("s3"):
        rows.append(f"S3：[打开目录]({join_url(links['s3'], prefix)})")
    if links.get("webdav"):
        rows.append(f"WebDAV：[打开目录]({join_url(links['webdav'], prefix)})")
    if not rows:
        return ""
    direct = []
    base = links.get("s3") or links.get("webdav") or ""
    for name in assets:
        if name.endswith(".hap") or name.startswith("SHA256SUMS") or name.startswith("MD5SUMS"):
            direct.append(f"- [{name}]({join_url(base, prefix, name)})")
    parts = [
        BEGIN,
        "> [!TIP]",
        "> **⚡ 国内加速下载（OSCA 联盟云）**",
        ">",
        "> " + " ・ ".join(rows),
        "> 内容与下方 GitHub Release 完全一致（HAP 与校验文件）。",
    ]
    if direct:
        parts += ["", "**直链**", ""] + direct
    parts.append(END)
    return "\n".join(parts)


def with_mirror_block(body, block):
    """Insert or replace the mirror block at the top of the release body."""
    if not block:
        return body
    if BEGIN in body and END in body:
        head, _, rest = body.partition(BEGIN)
        _, _, tail = rest.partition(END)
        return head + block + tail
    body = body.lstrip("\n")
    return block + "\n\n" + body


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
    block = build_mirror_block("releases/v9.9.9",
                               {"s3": "https://s3.example.com/bucket", "webdav": "https://dav.example.com/ohsidian"},
                               ["a.hap", "b.hap", "SHA256SUMS.txt", "MD5SUMS.txt", "icon.png"])
    assert BEGIN in block and END in block, "markers missing"
    assert "⚡ 国内加速下载" in block, "heading missing"
    assert "S3" in block and "WebDAV" in block, "protocol links missing"
    assert "https://s3.example.com/bucket/releases/v9.9.9/a.hap" in block, "direct link wrong"
    body1 = with_mirror_block("# v9\n\nhello\n", block)
    assert body1.startswith(BEGIN), "block should be prepended"
    body2 = with_mirror_block(body1, block)
    assert body2.count(BEGIN) == 1 and body2.count("⚡ 国内加速下载") == 1, "not idempotent"
    assert with_mirror_block("# v9\n", "") == "# v9\n", "empty block must be a no-op"
    assert build_mirror_block("x", {}, []) == "", "no links -> no block"
    share = build_share_block("https://user-ocloud.ihep.ac.cn/share/abc", "releases/v9.9.9")
    assert BEGIN in share and "OSCA 分享页" in share and "releases/v9.9.9" in share
    share_coded = build_share_block("https://user-ocloud.ihep.ac.cn/share/abc", "releases/v9.9.9", "663699")
    assert "提取码：`663699`" in share_coded
    share_rooted = build_share_block("https://user-ocloud.ihep.ac.cn/share/abc",
                                     "releases/v9.9.9", "", "releases")
    assert "进入 `v9.9.9/`" in share_rooted, "share root must be stripped from the shown path"
    combined = build_combined_block(
        "https://user-ocloud.ihep.ac.cn/share/abc", "663699", "releases/v9.9.9", "releases",
        [("a.hap", "https://x/a.hap")],
        datetime.datetime(2026, 1, 1, 0, 0, tzinfo=datetime.timezone.utc))
    assert "稳定分享页" in combined and "每周自动刷新" in combined and "a.hap" in combined
    presign = build_presign_block(
        [("a.hap", "https://x/a.hap")],
        datetime.datetime(2026, 1, 1, 0, 0, tzinfo=datetime.timezone.utc),
        "releases/v9.9.9")
    assert "预签名直链" in presign and "2026-01-01" in presign and "a.hap" in presign
    url = presign_get_url("https://fgws3-ocloud.ihep.ac.cn", "b", "releases/v9/a.hap",
                          "AK", "SK", "us-east-1", 3600)
    assert "X-Amz-Signature=" in url and "X-Amz-Expires=3600" in url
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

    assets = sorted(p.name for p in assets_dir.iterdir() if p.is_file()) if assets_dir.is_dir() else []
    ok = upload_assets(assets_dir, prefix, s3_cfg, dav_cfg, dry_run, s3_acl) \
        if assets_dir.is_dir() else set()

    # OSCA does NOT allow anonymous S3 reads (bucket policy 501, object ACL
    # ignored), so the advertised links come from one of:
    #   1. OSCA_SHARE_URL    - a public share page created once in the web console
    #                          (stable; recommended);
    #   2. OSCA_PRESIGN_EXPIRES - presigned direct links (automatic; <= 7 days);
    #   3. legacy anonymous public base (kept for other S3 providers).
    block = ""
    link_names = [n for n in assets if n.endswith(".hap")] + \
        [n for n in assets if n.startswith(("SHA256SUMS", "MD5SUMS"))]
    share_url = env("OSCA_SHARE_URL")
    share_code = env("OSCA_SHARE_PASSWORD") or env("OSCA_SHARE_CODE")
    share_root = env("OSCA_SHARE_ROOT", "releases")
    presign_raw = env("OSCA_PRESIGN_EXPIRES")
    presign_expires = int(presign_raw) if presign_raw.isdigit() else 0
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

    presign_block = ""
    if presign_expires > 0 and "s3" in ok and s3_cfg:
        if presign_expires > 604800:
            print("mirror: OSCA caps presigned URLs at 7 days (604800s); clamping", file=sys.stderr)
            presign_expires = 604800
        expires_at = datetime.datetime.now(datetime.timezone.utc) + \
            datetime.timedelta(seconds=presign_expires)
        pairs = []
        for name in link_names:
            pairs.append((name, presign_get_url(
                s3_cfg["endpoint"], s3_cfg["bucket"], f"{prefix}/{name}",
                s3_cfg["access_key_id"], s3_cfg["secret_access_key"],
                s3_cfg["region"], presign_expires)))
        presign_block = build_presign_block(pairs, expires_at, prefix)

    if share_url and presign_block:
        block = build_combined_block(share_url, share_code, prefix, share_root,
                                     pairs, expires_at)
    elif share_url:
        block = build_share_block(share_url, prefix, share_code, share_root)
    elif presign_block:
        block = presign_block

    if not block:
        # Public URL candidates: explicit Variable wins, otherwise derive from the
        # OSCA gateway (path-style: <endpoint>/<bucket>/...).
        s3_public = env("OSCA_S3_PUBLIC_BASE")
        if not s3_public and s3_cfg:
            base = s3_cfg["endpoint"].rstrip("/")
            if not base.startswith(("http://", "https://")):
                base = "https://" + base
            s3_public = f"{base}/{s3_cfg['bucket']}"
        dav_public = env("OSCA_WEBDAV_PUBLIC_BASE")
        if not dav_public and dav_cfg:
            dav_public = dav_cfg["url"].rstrip("/")

        links = {}
        advertised = {"s3": s3_public, "webdav": dav_public}
        if dry_run or env("OSCA_SKIP_PUBLIC_CHECK") == "1":
            for proto in ("s3", "webdav"):
                if proto in ok and advertised.get(proto):
                    links[proto] = advertised[proto]
        else:
            probe_name = next((n for n in assets if n.endswith(".hap")), assets[0] if assets else "")
            for proto in ("s3", "webdav"):
                base = advertised.get(proto)
                if proto not in ok or not base or not probe_name:
                    continue
                url = join_url(base, prefix, probe_name)
                reachable, detail = public_reachable(url)
                if reachable:
                    links[proto] = base
                else:
                    print(f"mirror: WARNING {proto} public URL not reachable anonymously "
                          f"({detail}): {url}\n"
                          "  -> this S3 gateway does not support anonymous reads; set "
                          "OSCA_SHARE_URL (stable share page) or OSCA_PRESIGN_EXPIRES=604800.\n"
                          "  -> the release body is left unchanged.", file=sys.stderr)
        block = build_mirror_block(prefix, links, assets)

    if not block:
        print("mirror: uploads done but no public base URL configured; release body unchanged")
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
