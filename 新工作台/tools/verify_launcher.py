"""Compile the native launcher; check startup, port fallback, cleanup and missing files."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory

from package_windows import WORKBENCH, compile_launcher


def check(root, scratch, *, success):
    (scratch / 'workbench.path').write_text(str(root), encoding='utf-8')
    state = scratch / ('state-' + root.name)
    state.mkdir()
    env = dict(os.environ, JINSHA_LAUNCHER_TEST_STATE=str(state),
               JINSHA_LIVE_UPDATES='off', JINSHA_AGENT_MODEL='off')
    result = subprocess.run([str(scratch / 'launcher.exe'), '--self-test'], env=env,
                            creationflags=subprocess.CREATE_NO_WINDOW, timeout=50)
    if not success:
        assert result.returncode == 1, 'Incomplete installation must fail'
        assert 'index.html' in (state / 'self-test-error.txt').read_text(encoding='utf-8-sig')
        assert not (state / 'self-test-result.txt').exists()
        return {'layout': 'incomplete', 'rejected': True}
    error = state / 'self-test-error.txt'
    assert result.returncode == 0, error.read_text(encoding='utf-8-sig') if error.exists() else 'Launcher failed'
    address = (state / 'self-test-result.txt').read_text(encoding='utf-8-sig')
    port = int(address.rsplit(':', 1)[1])
    assert 8733 <= port <= 8761, f'Busy default port must fall back: {address}'
    assert (state / 'ecology-workflow.sqlite').is_file(), 'User journal not initialized'
    with socket.socket() as released:
        released.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        released.bind(('127.0.0.1', port))
    return {'layout': str(root), 'port': port, 'serviceCleanedUp': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--portable-root', type=Path)
    parser.add_argument('--preview', type=Path, help='Save an offscreen render of the native control center')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='jinsha-启动器 测试-') as temp, socket.socket() as busy:
        scratch = Path(temp)
        compile_launcher(scratch / 'launcher.exe')
        node = shutil.which('node.exe')
        assert node, 'Node.js 24 required'
        (scratch / 'node.path').write_text(node, encoding='utf-8')
        try:
            busy.bind(('127.0.0.1', 8732))
            busy.listen()
        except OSError:
            pass  # A real existing listener also exercises fallback.
        results = [check(WORKBENCH, scratch, success=True)]
        if args.preview:
            args.preview.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(scratch / ('state-' + WORKBENCH.name) / 'launcher-preview.png', args.preview)
        if args.portable_root:
            results.append(check(args.portable_root.resolve(), scratch, success=True))
        incomplete = scratch / '不完整产品'
        (incomplete / 'server').mkdir(parents=True)
        (incomplete / 'server/index.ts').write_text('', encoding='utf-8')
        results.append(check(incomplete, scratch, success=False))
        print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
