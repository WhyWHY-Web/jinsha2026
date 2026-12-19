"""Build and test the self-contained Windows x64 web workbench ZIP."""

import argparse
from datetime import datetime, timezone
from hashlib import file_digest
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import ProxyHandler, Request, build_opener, urlopen
from zipfile import ZIP_DEFLATED, ZipFile


WORKBENCH = Path(__file__).resolve().parents[1]
REPOSITORY = WORKBENCH.parent
PACKAGE = "金沙江生态评估工作台"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
REQUIRED_SOURCE_FILES = [
    "data/stations.json",
    "data/climate.json",
    "data/climate_annual.json",
    "data/climate_monthly.json",
    "data/hydro.json",
    "data/hydro_annual.json",
    "data/hydro_monthly.json",
    "data/basin/jinsha_basin.geojson",
    "data/gee/annual.json",
    "data/rsei/rsei_all.json",
]
WORKBENCH_DATA = {
    "ecology": ("rsei-support.json",),
    "engineering": ("catalog.json", "types.ts"),
    "flood": ("glofas-daily.json.gz", "types.ts"),
    "water-quality": ("reports.ts",),
    "map-context": ("relief.webp",),
    "public-map": ("blue-marble.webp",),
}
ARCHIVE_DIRS = ("ghcn", "precipitation", "landcover", "scientific")
RIVER_FILES = ("river-mainstem.geojson", "rivers-major.geojson", "rivers.geojson", "rivers.source.json", "河网来源.md")
PROCESSOR_FILES = ("process_sentinel.py", "requirements-sentinel.txt")
PYTHON_EMBED = "https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip"
PYTHON_EMBED_SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
asset_hashes = {}


def execute(command, cwd=None, capture=False, env=None, timeout=None):
    return subprocess.run(
        [str(part) for part in command], cwd=cwd, check=True, env=env, timeout=timeout,
        creationflags=HIDDEN if capture else 0, capture_output=capture,
    )


def require_binary(path):
    if not path or not Path(path).is_file():
        raise FileNotFoundError(f"Missing executable: {path}")
    return Path(path).resolve()


def framework_csc():
    windows = Path(os.environ.get("WINDIR", "C:/Windows"))
    for architecture in ("Framework64", "Framework"):
        candidate = windows / "Microsoft.NET" / architecture / "v4.0.30319" / "csc.exe"
        if candidate.is_file():
            return candidate
    raise FileNotFoundError("The Windows .NET Framework C# compiler (csc.exe) was not found")


def compile_launcher(path):
    framework = framework_csc().parent
    execute([
        framework_csc(), "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
        "/codepage:65001", "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
        "/reference:System.Xaml.dll",
        *[f"/reference:{framework / 'WPF' / name}" for name in ("PresentationFramework.dll", "PresentationCore.dll", "WindowsBase.dll")],
        f"/win32icon:{WORKBENCH / 'tools/launcher.ico'}", f"/win32manifest:{WORKBENCH / 'tools/Launcher.manifest'}",
        f"/resource:{WORKBENCH / 'tools/LauncherWindow.xaml'},Jinsha.Launcher.xaml",
        f"/resource:{WORKBENCH / 'tools/launcher.ico'},Jinsha.Launcher.ico",
        f"/out:{path}", WORKBENCH / "tools" / "WindowsLauncher.cs", WORKBENCH / "tools" / "LauncherWindow.cs",
    ])


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def validated_asset(path, base, *, allow_empty=False):
    resolved = path.resolve(strict=True)
    resolved.relative_to(base.resolve(strict=True))
    if not resolved.is_file() or (not allow_empty and not resolved.stat().st_size):
        raise ValueError(f"Missing or empty portable asset: {path}")
    return resolved


def add(archive, path, destination, base, *, allow_empty=False):
    selected = validated_asset(path, base, allow_empty=allow_empty)
    archive.write(selected, f"{PACKAGE}/{destination}")
    asset_hashes[destination] = {"bytes": selected.stat().st_size, "sha256": file_hash(selected)}


def recovery_files():
    folder = WORKBENCH / "data/recovery"
    manifest = folder / "manifest.json"
    files = read_json(manifest)
    if "shigu.json.gz" not in files:
        raise ValueError("Missing forest recovery reference area")
    yield manifest
    for name, digest in files.items():
        if Path(name).name != name or not name.endswith((".json.gz", ".screen.json")):
            raise ValueError("Invalid recovery filename")
        path = validated_asset(folder / name, folder)
        if file_hash(path) != digest:
            raise ValueError(f"Recovery version mismatch at {name}")
        yield path


def preflight(source, node):
    list(recovery_files())
    for filename in PROCESSOR_FILES:
        validated_asset(WORKBENCH / "tools" / filename, WORKBENCH / "tools")
    for relative in REQUIRED_SOURCE_FILES:
        validated_asset(source / relative, source)
    for folder, names in WORKBENCH_DATA.items():
        for name in names:
            validated_asset(WORKBENCH / "data" / folder / name, WORKBENCH / "data")
    for name in RIVER_FILES:
        validated_asset(WORKBENCH / "data" / name, WORKBENCH / "data")
    for folder in ARCHIVE_DIRS:
        manifest_path = WORKBENCH / "data" / folder / "manifest.json"
        manifest = read_json(manifest_path)
        filename = manifest["file"]
        if Path(filename).name != filename or not filename.endswith(".csv.gz"):
            raise ValueError(f"Invalid archive filename at {manifest_path}")
        validated_asset(manifest_path, WORKBENCH / "data")
        validated_asset(manifest_path.parent / filename, WORKBENCH / "data")
    validated_asset(WORKBENCH / "data/scientific/profiles.json", WORKBENCH / "data")
    for folder, zooms in (("terrain", range(5, 10)), ("regional-dem", range(5, 8))):
        for zoom in zooms:
            if not next((WORKBENCH / "data" / folder / str(zoom)).glob("*/*.png"), None):
                raise ValueError(f"Missing offline terrain tiles at {folder}/{zoom}")
    if not next((source / "data/tiles_dem/10").glob("*/*.png"), None):
        raise ValueError("Missing original zoom-10 terrain")
    validated_asset(node.parent / "LICENSE", node.parent)
    print("Portable resource preflight passed; no deleted legacy web images are required.")


def add_build(archive):
    build = WORKBENCH / "dist"
    for path in sorted(build.rglob("*")):
        if path.is_file():
            add(archive, path, "app/dist/" + path.relative_to(build).as_posix(), build)
    for path in sorted((WORKBENCH / "server").glob("*.ts")):
        add(archive, path, "app/server/" + path.name, WORKBENCH / "server")
    for relative in ("README.md", "server/README.md", "src/learning.ts", "src/view-query.ts", "src/basin-tile-cache.ts"):
        add(archive, WORKBENCH / relative, "app/" + relative, WORKBENCH)
    for filename in PROCESSOR_FILES:
        add(archive, WORKBENCH / "tools" / filename, "app/tools/" + filename, WORKBENCH / "tools")
    metadata = '{"type":"module","private":true}\n'
    archive.writestr(f"{PACKAGE}/app/package.json", metadata)
    from hashlib import sha256
    asset_hashes["app/package.json"] = {"bytes": len(metadata.encode()), "sha256": sha256(metadata.encode()).hexdigest()}


def add_data(archive, projected):
    data = WORKBENCH / "data"
    for product in recovery_files():
        add(archive, product, 'app/data/recovery/' + product.name, data)
    for folder, names in WORKBENCH_DATA.items():
        for name in names:
            relative = f"{folder}/{name}"
            root = projected if relative in ("ecology/rsei-support.json", "flood/glofas-daily.json.gz", "engineering/catalog.json") else data
            add(archive, root / relative, f"app/data/{relative}", root)
    for name in RIVER_FILES:
        add(archive, data / name, f"app/data/{name}", data)
    for folder in ARCHIVE_DIRS:
        manifest_path = projected / folder / "manifest.json"
        manifest = read_json(manifest_path)
        filename = manifest["file"]
        if Path(filename).name != filename or not filename.endswith(".csv.gz"):
            raise ValueError(f"Invalid archive manifest filename at {manifest_path}")
        add(archive, manifest_path, f"app/data/{folder}/manifest.json", projected)
        add(archive, projected / folder / filename, f"app/data/{folder}/{filename}", projected)
    add(archive, data / "scientific/profiles.json", "app/data/scientific/profiles.json", data)
    remote = WORKBENCH / "public/remote-sensing"
    for path in sorted(remote.rglob("*")):
        if path.is_file():
            add(archive, path, "app/public/remote-sensing/" + path.relative_to(remote).as_posix(), remote)


    for folder, zooms in (("terrain", range(5, 10)), ("regional-dem", range(5, 8))):
        for zoom in zooms:
            tiles = sorted((data / folder / str(zoom)).glob("*/*.png"))
            if not tiles:
                raise ValueError(f"Missing offline terrain tiles at level {zoom} in {folder}")
            for tile in tiles:
                relative = tile.relative_to(data).as_posix()
                add(archive, tile, f"app/data/{relative}", data)
    add(archive, data / "regional-dem/complete", "app/data/regional-dem/complete", data)


def add_sources(archive, source, projected):
    for relative in REQUIRED_SOURCE_FILES:
        add(archive, projected / relative.removeprefix("data/"), "sources/" + relative, projected)
    tiles = sorted((source / "data/tiles_dem/10").glob("*/*.png"))
    if not tiles:
        raise ValueError("Missing original zoom-10 offline terrain tiles")
    for tile in tiles:
        relative = tile.relative_to(source).as_posix()
        add(archive, tile, f"sources/{relative}", source)


def add_licenses(archive, node):
    add(archive, node.parent / "LICENSE", "licenses/Node.js.txt", node.parent)
    packages = read_json(WORKBENCH / "package-lock.json")["packages"]
    for relative, details in packages.items():
        if not relative or details.get("dev"):
            continue
        directory = WORKBENCH / relative
        destination = "licenses/npm/" + relative.removeprefix("node_modules/")
        files = sorted(path for path in directory.glob("*") if path.is_file()
                       and path.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE")))
        for path in files:
            add(archive, path, f"{destination}/{path.name}", directory)


def prepare_geo_runtime(scratch):
    runtime = scratch / "python"
    archive_path = scratch / "python-embed.zip"
    with urlopen(PYTHON_EMBED, timeout=45) as response, archive_path.open("wb") as output:
        shutil.copyfileobj(response, output)
    if file_hash(archive_path) != PYTHON_EMBED_SHA256:
        raise ValueError("Embedded Python download checksum mismatch")
    with ZipFile(archive_path) as archive:
        archive.extractall(runtime)
    (runtime / "python313._pth").write_text("python313.zip\n.\nsite-packages\n", encoding="ascii")
    execute([
        sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--only-binary=:all:",
        "--platform", "win_amd64", "--python-version", "3.13", "--implementation", "cp", "--abi", "cp313",
        "--no-compile", "--target", runtime / "site-packages", "-r", WORKBENCH / "tools/requirements-sentinel.txt",
    ])
    execute([runtime / "python.exe", WORKBENCH / "tools/process_sentinel.py", "--check"], capture=True, timeout=30)
    return runtime


def write_package(zip_path, launcher, node, source, geo):
    asset_hashes.clear()
    projected = zip_path.parent / "projection"
    execute([node, "scripts/project_release.mjs", "--source", source / "data", "--data", WORKBENCH / "data",
             "--output", projected], cwd=WORKBENCH)
    with ZipFile(zip_path, "w", compression=ZIP_DEFLATED, compresslevel=3) as archive:
        add(archive, launcher, PACKAGE + ".exe", launcher.parent)
        add(archive, WORKBENCH / "tools/portable-readme.txt", "使用说明.txt", WORKBENCH)
        add(archive, node, "runtime/node.exe", node.parent)
        for path in sorted(geo.rglob("*")):
            relative = path.relative_to(geo)
            if path.is_file() and "__pycache__" not in relative.parts:
                add(archive, path, "runtime/python/" + relative.as_posix(), geo, allow_empty=True)
        add_build(archive)
        add_data(archive, projected / "data")
        add_sources(archive, source, projected / "source")
        add_licenses(archive, node)
        add(archive, WORKBENCH / "README.md", "来源与项目说明.md", WORKBENCH)
        for name in ("status.json", "forecast-latest.json", "observations-latest.json"):
            path = WORKBENCH / "data/live-data" / name
            if path.is_file():
                add(archive, path, "app/data/live-seed/" + name, WORKBENCH / "data/live-data")
        revision = execute(["git", "rev-parse", "HEAD"], cwd=REPOSITORY, capture=True).stdout.decode().strip()
        dirty = bool(execute(["git", "status", "--porcelain", "--untracked-files=no", "--", "新工作台"], cwd=REPOSITORY, capture=True).stdout.strip())
        manifest = {"product": PACKAGE, "version": read_json(WORKBENCH / "package.json")["version"],
                    "gitCommit": revision, "uncommittedChanges": dirty, "builtAt": datetime.now(timezone.utc).isoformat(),
                    "forecast": "Open-Meteo meteorological drivers; ecology stress model uncalibrated",
                    **read_json(projected / "window.json"), "assets": asset_hashes}
        archive.writestr(f"{PACKAGE}/BUILD.json", json.dumps(manifest, ensure_ascii=False, indent=2))


def local_url(base, route, body=None, *, timeout=5):
    request = build_opener(ProxyHandler({}))
    target = base + route
    if body is not None:
        target = Request(target, json.dumps(body).encode("utf-8"), {"Content-Type": "application/json"})
    with request.open(target, timeout=timeout) as response:
        return response.read()


def exercise_portable_data(root, state, launcher_port):
    """Start the packaged service directly to verify the data-dependent entry points."""
    with socket.socket() as available:
        available.bind(("127.0.0.1", 0))
        port = available.getsockname()[1]
        if port == launcher_port:
            with socket.socket() as alternate:
                alternate.bind(("127.0.0.1", 0))
                port = alternate.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = dict(os.environ)
    for inherited in ("NODE_OPTIONS", "NODE_PATH", "JINSHA_WORKBENCH_ORIGIN"):
        env.pop(inherited, None)
    env.update(
        JINSHA_WORKBENCH_SOURCE=str(root / "sources"), JINSHA_WORKBENCH_PORT=str(port),
        JINSHA_WORKBENCH_STATE=str(state / "ecology-workflow.sqlite"), JINSHA_AGENT_MODEL="off", JINSHA_LIVE_UPDATES="off",
        JINSHA_WORKBENCH_RUNTIME=str(state / "live-data"),
        JINSHA_GEO_PYTHON=str(root / "runtime/python/python.exe"),
        PATH=str(Path(os.environ["SystemRoot"]) / "System32"),
    )
    with subprocess.Popen(
        [str(root / "runtime/node.exe"), "--disable-warning=ExperimentalWarning", "server/index.ts"],
        cwd=root / "app", env=env, creationflags=HIDDEN, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    ) as service:
        try:
            for _ in range(100):
                if service.poll() is not None:
                    raise RuntimeError(service.stderr.read().decode("utf-8", errors="replace"))
                try:
                    if json.loads(local_url(base, "/api/health"))["ok"]:
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise TimeoutError("The extracted package failed its local health check")
            requirements = {
                "/api/dashboard": ("stations", 20),
                "/api/ecology/assess?year=2025": ("metricDefinitions", 18),
                "/api/layers/rsei?year=2025": ("values", 27),
                "/api/engineering": ("projects", 4),
                "/api/water-quality": ("sections", 8),
                "/api/flood/replay": ("events", 8),
                "/api/recovery/catalog": ("areas", 5),
                "/api/scientific": ("datasets", None),
            }
            for route, (key, minimum) in requirements.items():
                result = json.loads(local_url(base, route))
                if minimum is None:
                    if not result:
                        raise RuntimeError(f"Empty packaged response: {route}")
                elif len(result.get(key, [])) < minimum:
                    raise RuntimeError(f"Incomplete packaged data at {route}")
            processor = json.loads(local_url(base, "/api/remote-sensing", timeout=35))["processor"]
            if not processor["available"]:
                raise RuntimeError("The packaged geography runtime did not start: " + processor["detail"])
            for filename in PROCESSOR_FILES:
                validated_asset(root / "app/tools" / filename, root / "app/tools")
            if not (state / "live-data/remote-sensing").is_dir():
                raise RuntimeError("The packaged service did not use the per-user remote runtime")
            report = json.loads(local_url(base, "/api/ecology/assess?year=2025&compareYear=2020"))
            if report["comparison"]["count"] != 20:
                raise RuntimeError("The portable two-period assessment has incomplete samples")
            rsei = json.loads(local_url(base, "/api/layers/rsei-pair?startYear=2020&endYear=2025"))
            if len(rsei["areas"]) != 28 or rsei["areas"]["basin"]["start"]["validPixels"] < 1:
                raise RuntimeError("The portable RSEI comparison is incomplete")
            evidence = {
                "schema": "jinsha-evidence-v1", "kind": "assessment", "id": report["run"]["sha256"],
                "title": "Portable evidence check", "savedAt": datetime.now(timezone.utc).isoformat(),
                "viewUrl": base + "/?scene=ecology&year=2025", "report": report,
            }
            local_url(base, "/api/evidence", {"action": "save", "run": evidence})
            field_csv = (
                "kind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\n"
                "sensor,portable-test,Test station,2025-01-01T00:00:00Z,100,28,,,,,precipitation,0,mm,Test reading"
            )
            preview = json.loads(local_url(base, "/api/field-data/preview", {"csv": field_csv}))
            local_url(base, "/api/field-data/imports", {
                "csv": field_csv, "reason": "Portable persistence check", "previewHash": preview["previewHash"],
            })
            catalog = json.loads(local_url(base, "/api/catalog"))["datasets"]
            queryable = [item["id"] for item in catalog if item.get("queryable")]
            if len(queryable) < 4:
                raise RuntimeError("Packaged archive index lacks public datasets")
            for identifier in queryable:
                result = json.loads(local_url(base, f"/api/archives/{identifier}?limit=1"))
                if not result.get("rows"):
                    raise RuntimeError(f"Unable to read packaged archive {identifier}")
            local_png = next((root / "app/data/terrain/5").glob("*/*.png"))
            route = "/assets/source/" + local_png.relative_to(root / "app/data").as_posix()
            if not local_url(base, route).startswith(b"\x89PNG"):
                raise RuntimeError("Missing offline terrain response")
            if not local_url(base, "/assets/source/blue-marble.webp").startswith(b"RIFF"):
                raise RuntimeError("Missing offline satellite response")
            history = json.loads(local_url(base, "/api/dashboard"))["ndviHistory"]
            if len(history) != 20 or any(not points for points in history.values()):
                raise RuntimeError("Incomplete packaged NDVI history")
            return evidence["id"]
        finally:
            if service.poll() is None:
                service.terminate()
            service.communicate(timeout=5)


def smoke(zip_path, scratch):
    extract = scratch / "便携测试 路径"
    state = scratch / "测试用户数据"
    with ZipFile(zip_path) as archive:
        archive.extractall(extract)
    root = extract / PACKAGE
    state.mkdir(parents=True)
    env = dict(os.environ, JINSHA_LAUNCHER_TEST_STATE=str(state), JINSHA_LIVE_UPDATES="off",
               PATH=str(Path(os.environ["SystemRoot"]) / "System32"))
    env.pop("JINSHA_GEO_PYTHON", None)
    with socket.socket() as busy:
        try:
            busy.bind(("127.0.0.1", 8732))
            busy.listen()
        except OSError:
            # The existing service already provides the occupied default port.
            pass
        result = subprocess.run(
            [str(root / (PACKAGE + ".exe")), "--self-test"], cwd=extract, env=env,
            creationflags=HIDDEN, timeout=45,
        )
    if result.returncode:
        error = state / "self-test-error.txt"
        raise RuntimeError(error.read_text(encoding="utf-8-sig") if error.exists() else "Windows launch self-test failed")
    selected = (state / "self-test-result.txt").read_text(encoding="utf-8-sig")
    if not selected.startswith("http://127.0.0.1:") or selected.endswith(":8732"):
        raise RuntimeError(f"Fallback port check failed: {selected}")
    if not (state / "ecology-workflow.sqlite").is_file():
        raise RuntimeError("No per-user journal was created during launch")
    evidence_id = exercise_portable_data(root, state, int(selected.rsplit(":", 1)[1]))
    check_restarted_state(root, state, evidence_id)
    print(f"Validated the compiled launcher in a fresh path. Its fallback address was {selected}")


def check_restarted_state(root, state, evidence_id):
    launcher = root / (PACKAGE + ".exe")
    env = dict(os.environ, JINSHA_LAUNCHER_TEST_STATE=str(state), JINSHA_LIVE_UPDATES="off",
               JINSHA_LAUNCHER_TEST_EVIDENCE=evidence_id)
    result = subprocess.run([str(launcher), "--self-test"], cwd=root, env=env, creationflags=HIDDEN, timeout=45)
    if result.returncode:
        error = state / "self-test-error.txt"
        raise RuntimeError(error.read_text(encoding="utf-8-sig") if error.exists() else "Portable restart check failed")


def file_hash(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node", type=Path, default=shutil.which("node.exe"), help="Node.js 24 x64 node.exe with sibling LICENSE")
    parser.add_argument("--source", type=Path, default=REPOSITORY / "系统", help="Path to the selected original archive")
    parser.add_argument("--output", type=Path, default=REPOSITORY / "dist/Jinsha-Workbench-Windows-x64.zip")
    parser.add_argument("--skip-build", action="store_true", help="Use the current, already built workbench/dist")
    parser.add_argument("--preflight", action="store_true", help="Validate required files without building or packaging")
    args = parser.parse_args()
    if os.name != "nt":
        parser.error("Use Windows to compile and test this x64 package")
    node = require_binary(args.node)
    version = execute([node, "-p", "JSON.stringify([process.platform,process.arch,process.versions.node])"], capture=True)
    platform, arch, release = json.loads(version.stdout)
    if platform != "win32" or arch != "x64" or int(release.split(".")[0]) != 24:
        parser.error("Select a Windows x64 Node.js 24 runtime")
    execute([node, "-e", "require('node:sqlite').DatabaseSync"], capture=True)
    preflight(args.source.resolve(), node)
    if args.preflight:
        return
    if not args.skip_build:
        npm = require_binary(shutil.which("npm.cmd"))
        execute([npm, "run", "build"], cwd=WORKBENCH)
    validated_asset(WORKBENCH / "dist/index.html", WORKBENCH / "dist")
    output = args.output.resolve()
    if output.suffix.lower() != ".zip":
        parser.error("--output must be a ZIP file")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="jinsha-package-", dir=output.parent) as directory:
        scratch = Path(directory)
        launcher = scratch / (PACKAGE + ".exe")
        archive = scratch / "portable.zip"
        compile_launcher(launcher)
        geo = prepare_geo_runtime(scratch)
        write_package(archive, launcher, node, args.source.resolve(), geo)
        smoke(archive, scratch)
        archive.replace(output)
    checksum = file_hash(output)
    output.with_suffix(".zip.sha256").write_text(f"{checksum}  {output.name}\n", encoding="ascii")
    print(f"{output}\n{output.stat().st_size:,} bytes · SHA-256 {checksum}")


if __name__ == "__main__":
    main()
