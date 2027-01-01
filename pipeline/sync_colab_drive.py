"""Sync rendered 262K AI windows from Google Drive (Colab) and publish live to GitHub shards.

Usage:
  pipeline/.venv-ml/bin/python -u pipeline/sync_colab_drive.py
  pipeline/.venv-ml/bin/python -u pipeline/sync_colab_drive.py --dry-run
  pipeline/.venv-ml/bin/python -u pipeline/sync_colab_drive.py --no-push
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import ai_city_daemon as daemon  # noqa: E402


def _gdrive_json(*args: str):
    res = subprocess.run(["gdrive", *args, "--json"], capture_output=True, text=True, check=True)
    return json.loads(res.stdout) if res.stdout.strip() else []


def _find_child_folder(parent_id: str, name: str) -> str | None:
    items = _gdrive_json("readonly", "ls", parent_id, "--max", "200")
    for item in items:
        if item.get("name") == name and "folder" in str(item.get("mimeType", "")):
            return item["id"]
    return None


def _download_file(file_id: str, dst: Path, retries: int = 3):
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(dst.suffix + ".tmp")
    for attempt in range(1, retries + 1):
        try:
            subprocess.run(["gdrive", "readonly", "download", file_id, "--out", str(tmp)], check=True, capture_output=True)
            tmp.replace(dst)
            return
        except subprocess.CalledProcessError:
            tmp.unlink(missing_ok=True)
            if attempt >= retries:
                raise
            time.sleep(3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--folder-id", type=str, default="", help="Optional PixelAmdavad-Colab Drive folder ID")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--rebuild-all", action="store_true")
    ap.add_argument("--out-folder", type=str, default="v5d_out", help="Drive subfolder inside PixelAmdavad-Colab")
    args = ap.parse_args()

    root_id = args.folder_id
    if not root_id:
        matches = _gdrive_json("readonly", "search", "--name-exact", "PixelAmdavad-Colab")
        folders = [m for m in matches if "folder" in str(m.get("mimeType", ""))]
        if not folders:
            raise SystemExit("Folder 'PixelAmdavad-Colab' not found in Google Drive.")
        root_id = folders[0]["id"]
    print(f"Syncing from PixelAmdavad-Colab ({root_id})...")

    out_id = _find_child_folder(root_id, args.out_folder)
    if not out_id:
        raise SystemExit(f"Subfolder '{args.out_folder}' not found inside PixelAmdavad-Colab.")

    # Merge empty_p2.json if present on Drive
    out_items = _gdrive_json("readonly", "ls", out_id, "--max", "200")
    for item in out_items:
        if item.get("name") == "empty_p2.json":
            if not args.dry_run:
                with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tf:
                    tmp_path = Path(tf.name)
                try:
                    _download_file(item["id"], tmp_path)
                    remote_empty = set(json.loads(tmp_path.read_text()))
                    local_empty = set(json.loads(daemon.EMPTY_P2_PATH.read_text())) if daemon.EMPTY_P2_PATH.exists() else set()
                    merged = sorted(local_empty | remote_empty)
                    daemon.EMPTY_P2_PATH.parent.mkdir(parents=True, exist_ok=True)
                    daemon.EMPTY_P2_PATH.write_text(json.dumps(merged))
                    print(f"Merged empty_p2.json ({len(merged)} empty windows tracked).")
                finally:
                    tmp_path.unlink(missing_ok=True)

    new_windows: dict[str, set[tuple[int, int]]] = {"p1": set(), "p2": set()}
    tasks: list[tuple[str, str, int, int, Path, str, dict]] = []
    synced_path = daemon.WORK_DIR / "drive_synced.json"
    synced: dict[str, dict] = {}
    if synced_path.exists():
        try:
            synced = json.loads(synced_path.read_text())
        except Exception:
            synced = {}

    for phase, win_dir, prefix in (
        ("p1", daemon.P1_WIN_DIR, "p1"),
        ("p2", daemon.P2_WIN_DIR, "p2"),
    ):
        sub_id = _find_child_folder(out_id, f"{phase}_win")
        if not sub_id:
            continue
        files = _gdrive_json("readonly", "ls", sub_id, "--max", "0")
        for f in files:
            name = f.get("name", "")
            if not (name.startswith(f"{prefix}_") and name.endswith(".webp")):
                continue
            parts = name[:-5].split("_")
            if len(parts) != 3:
                continue
            try:
                gx, gy = int(parts[1]), int(parts[2])
            except ValueError:
                continue
            dst = win_dir / name
            meta = {"size": str(f.get("size", "")), "modifiedTime": str(f.get("modifiedTime", ""))}
            prev = synced.get(name)
            exists_ok = dst.exists() and dst.stat().st_size > 1000
            local_size = str(dst.stat().st_size) if exists_ok else ""
            size_mismatch = bool(exists_ok and meta["size"] and local_size != meta["size"])
            # Re-download if Drive file was overwritten/upgraded (e.g. V3 hero re-render)
            changed = (prev is not None and (
                (meta["modifiedTime"] and prev.get("modifiedTime") != meta["modifiedTime"])
                or (meta["size"] and prev.get("size") != meta["size"])
            )) or size_mismatch
            if exists_ok and not changed:
                if prev is None:
                    synced[name] = meta
                    new_windows[phase].add((gx, gy))
                continue
            tasks.append((phase, f["id"], gx, gy, dst, name, meta))

    print(f"Found {len(tasks)} new/updated Colab window(s) to download.")
    if not tasks and not args.rebuild_all:
        if not args.dry_run and synced:
            synced_path.parent.mkdir(parents=True, exist_ok=True)
            synced_path.write_text(json.dumps(synced, separators=(",", ":")))
        print("Already up to date.")
        return

    if args.dry_run:
        for phase, _fid, gx, gy, dst, _name, _meta in tasks[:20]:
            print(f"  [dry-run] {phase} ({gx},{gy}) -> {dst}")
        if len(tasks) > 20:
            print(f"  ... and {len(tasks) - 20} more")
        return

    done = 0
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = {pool.submit(_download_file, fid, dst): (phase, gx, gy, dst, name, meta) for phase, fid, gx, gy, dst, name, meta in tasks}
        for fut in as_completed(futs):
            phase, gx, gy, dst, name, meta = futs[fut]
            fut.result()
            new_windows[phase].add((gx, gy))
            synced[name] = meta
            done += 1
            if done % 25 == 0 or done == len(tasks):
                print(f"  Downloaded {done}/{len(tasks)} windows")

    p1_all = daemon.build_p1_priority_windows()
    p2_all = daemon.build_p2_priority_windows()
    daemon.publish_batch(
        new_windows["p1"],
        new_windows["p2"],
        rebuild_all=args.rebuild_all,
        push=not args.no_push,
        p1_target_count=len(p1_all),
        p2_target_count=len(p2_all),
    )

    synced_path.parent.mkdir(parents=True, exist_ok=True)
    synced_path.write_text(json.dumps(synced, separators=(",", ":")))


if __name__ == "__main__":
    main()
