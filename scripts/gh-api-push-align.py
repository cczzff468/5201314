#!/usr/bin/env python3
"""
v4.9.45 差量全量对齐推送（GitHub Git Data API）。
与 gh-api-push.py 不同：支持【删除】（QQ App 下线需要把远端多出的文件从树里去掉）。
步骤：
  1. GET 远程 main head → head tree
  2. 递归列出远程树全部文件 {path: (sha, mode)}
  3. git ls-files -s 列本地全部跟踪文件 {path: (sha, mode)}
  4. 差集：
     - 本地新增/变化（blob sha 不同）→ cat-file 读内容 → base64 建 blob → tree 条目
     - 本地不存在（远程有）→ tree 条目 sha=None（删除）
  5. base_tree=远程树 建 tree → commit(parent=远程 head) → PATCH ref
用法： python3 scripts/gh-api-push-align.py "commit message"
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request
import urllib.error

REPO = "cczzff468/5201314"
BRANCH = "main"
API = f"https://api.github.com/repos/{REPO}"


def _load_token() -> str:
    tok = os.environ.get("GH_TOKEN", "").strip()
    if not tok:
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        p = os.path.join(root, ".gh-token")
        if os.path.isfile(p):
            with open(p) as fh:
                tok = fh.read().strip()
    if not tok:
        print("!! 未找到 token")
        sys.exit(1)
    return tok


def api(method: str, path: str, payload: dict | None = None, raw_body: bytes | None = None) -> dict:
    data = raw_body if raw_body is not None else (json.dumps(payload).encode() if payload is not None else None)
    req = urllib.request.Request(f"{API}{path}", data=data, method=method, headers={
        "Authorization": f"Bearer {_load_token()}",
        "Content-Type": "application/json",
        "Accept": "application/vnd.github+json",
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            body = e.read().decode()[:400]
            if e.code in (403, 429, 500, 502) and attempt < 3:
                time.sleep(6 * (attempt + 1))
                continue
            print(f"!! GitHub API 错误 {e.code} {path}: {body}")
            sys.exit(1)
        except Exception as e:
            if attempt < 3:
                time.sleep(4)
                continue
            print(f"!! 网络错误 {path}: {e}")
            sys.exit(1)
    return {}


def git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def remote_tree_flat(tree_sha: str) -> dict:
    """递归展开远程树（处理 truncated 分页）"""
    out: dict = {}
    def walk(sha: str, prefix: str) -> None:
        t = api("GET", f"/git/trees/{sha}?recursive=1")
        for it in t.get("tree", []):
            if it["type"] == "blob":
                out[it["path"]] = (it["sha"], it["mode"])
        # truncated 时按子树逐个拉
        if t.get("truncated"):
            t2 = api("GET", f"/git/trees/{sha}")
            for it in t2.get("tree", []):
                if it["type"] == "tree":
                    walk(it["sha"], (prefix + it["path"] + "/") if prefix else it["path"] + "/")
    walk(tree_sha, "")
    return out


def main() -> None:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    msg = sys.argv[1] if len(sys.argv) > 1 else "chore: align remote main with local tree"

    ref = api("GET", f"/git/ref/heads/{BRANCH}")
    head_sha = ref["object"]["sha"]
    head_commit = api("GET", f"/commits/{head_sha}")
    head_tree = head_commit["commit"]["tree"]["sha"]
    print(f"==> 远程 main head: {head_sha[:12]}  ({head_commit['commit']['message'].splitlines()[0][:60]})")

    remote_files = remote_tree_flat(head_tree)
    print(f"==> 远程树文件数: {len(remote_files)}")

    local_files: dict = {}
    for line in git("ls-files", "-s").splitlines():
        parts = line.split("\t", 1)
        if len(parts) != 2:
            continue
        meta, path = parts
        seg = meta.split()
        if len(seg) < 2:
            continue
        local_files[path.strip()] = (seg[1], seg[0])  # (blob sha, mode)

    updates = {p: v for p, v in local_files.items() if remote_files.get(p, (None,))[0] != v[0]}
    deletes = [p for p in remote_files if p not in local_files]
    print(f"==> 需上传/更新: {len(updates)}   需删除: {len(deletes)}")

    if not updates and not deletes:
        print("没有需要推送的内容")
        return

    # 大小保护 + blob 上传
    tree_items: list = []
    for i, (path, (lsha, mode)) in enumerate(sorted(updates.items())):
        blob = subprocess.run(["git", "cat-file", "blob", lsha], capture_output=True, check=True).stdout
        size = len(blob)
        if size > 100 * 1024 * 1024:
            print(f"    !! 跳过 >100MB: {path}")
            continue
        b64 = base64.b64encode(blob).decode()
        created = api("POST", "/git/blobs", raw_body=json.dumps({"content": b64, "encoding": "base64"}).encode())
        m = "100755" if mode == "100755" else "100644"
        tree_items.append({"path": path, "mode": m, "type": "blob", "sha": created["sha"]})
        print(f"    [{i+1}/{len(updates)}] blob {path} ({size}B)")
    for path in sorted(deletes):
        tree_items.append({"path": path, "mode": "100644", "type": "blob", "sha": None})

    tree = api("POST", "/git/trees", {"base_tree": head_tree, "tree": tree_items})
    print(f"==> 新 tree: {tree['sha'][:12]}")

    commit = api("POST", "/git/commits", {"message": msg, "tree": tree["sha"], "parents": [head_sha]})
    print(f"==> 新 commit: {commit['sha'][:12]}")

    api("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": commit["sha"], "force": False})
    print(f"==> 已推送 {REPO}@{BRANCH}  {commit['sha'][:12]}")
    with open(".gh-remote-head", "w") as fh:
        fh.write(commit["sha"])


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        print(f"!! 失败: {e}")
        sys.exit(1)
