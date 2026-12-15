#!/usr/bin/env python3
"""gh-api-push 的整提交版：把本地 HEAD 相对远程 main 的差异（新增/修改/删除）经 GitHub
REST API 推上去（沙箱 git 协议受限；比 --all 版多支持删除文件——树条目 sha=None）。
"""
import base64
import json
import os
import subprocess
import sys
import urllib.request

REPO = "cczzff468/5201314"
BRANCH = "main"
API = f"https://api.github.com/repos/{REPO}"


def _load_token() -> str:
    tok = os.environ.get("GH_TOKEN", "").strip()
    if tok:
        return tok
    marker = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".gh-token")
    if os.path.isfile(marker):
        with open(marker) as fh:
            tok = fh.read().strip()
        if tok:
            return tok
    print("!! 未找到 token：请设置环境变量 GH_TOKEN 或创建 .gh-token 文件")
    sys.exit(1)


def api(method: str, path: str, payload: dict | None = None) -> dict:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        f"{API}{path}",
        data=data,
        headers={
            "Authorization": f"Bearer {_load_token()}",
            "Content-Type": "application/json",
            "Accept": "application/vnd.github+json",
        },
        method=method,
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def git(*args: str) -> str:
    return subprocess.run(["git", "-c", "core.quotepath=false", *args], capture_output=True, text=True, check=True).stdout


def _unquote(p: str) -> str:
    """git 路径引号转义兑底（\347 八进制序列 → UTF-8）；quotepath=false 后一般不触发"""
    if len(p) >= 2 and p.startswith('"') and p.endswith('"'):
        body = p[1:-1]
        out = bytearray()
        i = 0
        while i < len(body):
            if body[i] == "\\" and i + 1 < len(body):
                c = body[i + 1]
                if c in '00010234567' and i + 3 < len(body):
                    out += int(body[i + 1 : i + 4], 8)
                    i += 4
                    continue
                out += ord(c)
                i += 2
            else:
                out += body[i].encode()
                i += 1
        return out.decode("utf-8", "replace")
    return p


def main() -> None:
    os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    _load_token()

    ref = api("GET", f"/git/ref/heads/{BRANCH}")
    head_sha = ref["object"]["sha"]
    head_commit = api("GET", f"/commits/{head_sha}")
    head_tree = head_commit["commit"]["tree"]["sha"]
    print(f"==> 远程 main head: {head_sha[:12]} ({head_commit['commit']['message'].splitlines()[0][:60]})")

    # 树对比（git blob sha 内容寻址，直接可比）：远程递归树 vs 本地 HEAD 递归树
    # —— 不要求远程提交存在于本地（API 造的提交本地没有），任何分叉状态都能算出精确差异
    remote_tree = api("GET", f"/git/trees/{head_tree}?recursive=1")
    remote_map = {e["path"]: e["sha"] for e in remote_tree.get("tree", []) if e["type"] == "blob"}
    local_entries = git("ls-tree", "-r", "HEAD").splitlines()
    local_map = {}
    local_modes = {}
    for line in local_entries:
        meta, path = (line.split("\t", 1) + [""])[:2]
        parts = meta.split()
        if len(parts) >= 3:
            clean = _unquote(path.strip())
            local_map[clean] = parts[2]
            local_modes[clean] = parts[0]

    entries = []
    n_add = n_mod = n_del = 0
    for path, sha in local_map.items():
        if remote_map.get(path) == sha:
            continue  # 内容一致
        if not os.path.isfile(path):
            print(f"    !! 跳过（工作区不存在）: {path}")
            continue
        size = os.path.getsize(path)
        if size > 100 * 1024 * 1024:
            print(f"    !! 跳过 >100MB: {path}")
            continue
        with open(path, "rb") as fh:
            content_b64 = base64.b64encode(fh.read()).decode()
        blob = api("POST", "/git/blobs", {"content": content_b64, "encoding": "base64"})
        entries.append({"path": path, "mode": local_modes.get(path, "100644"), "type": "blob", "sha": blob["sha"]})
        if path in remote_map:
            n_mod += 1
            print(f"    M    {path} ({size}B)")
        else:
            n_add += 1
            print(f"    A    {path} ({size}B)")
    for path in remote_map:
        if path not in local_map:
            entries.append({"path": path, "mode": "100644", "type": "blob", "sha": None})
            n_del += 1
            print(f"    DEL  {path}")

    if not entries:
        print("没有差异需要推送")
        return

    tree = api("POST", "/git/trees", {"base_tree": head_tree, "tree": entries})
    print(f"==> 新 tree: {tree['sha'][:12]}（+{n_add} ~{n_mod} -{n_del}）")

    msg = git("log", "-1", "--pretty=%B").strip()
    author_name = git("log", "-1", "--pretty=%an").strip() or "Z User"
    author_email = git("log", "-1", "--pretty=%ae").strip() or "z@container"
    commit = api("POST", "/git/commits", {
        "message": msg,
        "tree": tree["sha"],
        "parents": [head_sha],
        "author": {"name": author_name, "email": author_email},
    })
    print(f"==> 新 commit: {commit['sha'][:12]}")

    api("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": commit["sha"], "force": False})
    print(f"==> 已推送到 {REPO}@{BRANCH} {commit['sha'][:12]}")
    with open(".gh-remote-head", "w") as fh:
        fh.write(commit["sha"])


if __name__ == "__main__":
    main()
