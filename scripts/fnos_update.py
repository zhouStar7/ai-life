"""Local AI Life updater. The web container has no Docker or source access."""
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import struct
import grp
import socketserver
import sqlite3
import subprocess
import tempfile
import threading
import time

ROOT = Path('/var/lib/ai-life-updater')
RUN = Path('/run/ai-life')
BASE = ROOT / 'compose.yaml'
LIVE = ROOT / 'active.json'
STATUS = ROOT / 'status.json'
REMOTE = 'https://github.com/zhouStar7/ai-life.git'
DATA = '/app/server/data'
MEDIA = DATA + '/media'
SHA = re.compile('[0-9a-f]{40}')
lock = threading.RLock()


def command(*args, cwd=ROOT, timeout=120):
    return subprocess.run(args, cwd=cwd, check=True, timeout=timeout,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'}).stdout.strip()


def write(path, value):
    temp = path.with_suffix('.tmp')
    with temp.open('w') as out:
        json.dump(value, out)
        out.flush()
        os.fsync(out.fileno())
    temp.replace(path)


def read(path):
    return json.loads(path.read_text())


def progress(**fields):
    with lock:
        write(STATUS, {**read(STATUS), **fields})


def compose(*args):
    return command('docker', 'compose', '-p', 'ai-life', '-f', BASE, '-f', LIVE, *args)


def container():
    cid = compose('ps', '-q', 'app')
    if not re.fullmatch('[a-f0-9]{12,64}', cid):
        raise ValueError('expected one running app')
    info = json.loads(command('docker', 'inspect', cid))[0]
    labels = info['Config']['Labels']
    if labels['com.docker.compose.project'] != 'ai-life' or labels['com.docker.compose.service'] != 'app':
        raise ValueError('wrong service')
    return info


def check():
    with lock:
        state = read(STATUS)
        if state['busy'] or state.get('blocked'):
            return
        current = state['current']
    try:
        repo = ROOT / 'source.git'
        if not repo.exists():
            command('git', 'init', '--bare', repo)
        command('git', 'fetch', '--no-tags', REMOTE, 'refs/heads/main:refs/heads/main', cwd=repo, timeout=600)
        version = command('git', 'rev-parse', 'refs/heads/main', cwd=repo)
        if not SHA.fullmatch(version):
            raise ValueError('bad revision')
        command('git', 'merge-base', '--is-ancestor', current, version, cwd=repo)
        notes = command('git', 'log', '-12', '--format=%s', current+'..'+version, cwd=repo)
        message = '已是最新版本' if version == current else '发现新版本，等待管理员确认'
        update = dict(available=None if version == current else version, notes=notes[:1500], phase=message)
    except Exception:
        update = dict(available=None, notes='', phase='查版失败，请检查来源、网络和基线')
    with lock:
        latest = read(STATUS)
        if not latest['busy'] and latest['current'] == current and not latest.get('blocked'):
            progress(**update)


def copy_tree(source, target):
    target.mkdir()
    command('cp', '-a', str(source) + '/.', target, timeout=3600)


def stage(mounts, job):
    # The stopped container's original volumes stay untouched for rollback.
    if DATA not in mounts or set(mounts) - {DATA, MEDIA}:
        raise ValueError('unsupported data mount')
    result = []
    for destination, source in mounts.items():
        name = 'data' if destination == DATA else 'media'
        backup = job / ('backup-' + name)
        copy_tree(source, backup)
        if destination == DATA:
            db = backup / 'personal.sqlite'
            if not db.is_file() or db.is_symlink():
                raise ValueError('missing database')
        work = job / name
        copy_tree(backup, work)
        if destination == DATA:
            with closing(sqlite3.connect((work / 'personal.sqlite').as_uri() + '?mode=ro', uri=True)) as conn:
                if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                    raise ValueError('database integrity')
        result.append({'type': 'bind', 'source': str(work), 'target': destination})
    return result


def wait_healthy(inspect, expected):
    for _ in range(60):
        info = inspect()
        if info['Image'] != expected or not info['State']['Running']:
            raise ValueError('wrong image or stopped')
        if info['State'].get('Health', {}).get('Status') == 'healthy':
            return
        time.sleep(3)
    raise TimeoutError('health')


def probe(image, volumes, job):
    # The image CMD migrates before starting. Never inherit Compose ports,
    # networks, the updater socket or host secrets in this disposable process.
    args = ['docker', 'run', '-d', '--network', 'none', '--pull', 'never',
            '--name', job.name, '--restart', 'no']
    for mount in volumes:
        args.extend(['--mount', 'type=bind,src=' + mount['source'] + ',dst=' + mount['target']])
    expected = command('docker', 'image', 'inspect', '--format', '{{.Id}}', image)
    cid = command(*args, expected)
    if not re.fullmatch('[a-f0-9]{64}', cid):
        raise ValueError('missing candidate')
    try:
        wait_healthy(lambda: json.loads(command('docker', 'inspect', cid))[0], expected)
        command('docker', 'stop', '-t', '60', cid)
    finally:
        command('docker', 'rm', '-f', cid)
    return expected


def start(config):
    write(LIVE, config)
    compose('up', '-d', '--force-recreate', '--no-build', '--no-deps', '--pull', 'never', 'app')
    expected = command('docker', 'image', 'inspect', '--format', '{{.Id}}', config['services']['app']['image'])
    wait_healthy(container, expected)


def install(version):
    exposed = False
    old = None
    phase = '拉取指定源码'
    try:
        job = Path(tempfile.mkdtemp(dir=ROOT, prefix='release-'))
        progress(phase=phase)
        source = job / 'src'
        command('git', 'clone', '--no-checkout', '--branch', 'main', '--no-local', ROOT / 'source.git', source, timeout=600)
        command('git', 'checkout', '--detach', version, cwd=source)
        if command('git', 'rev-parse', 'HEAD', cwd=source) != version:
            raise ValueError('changed revision')
        phase = '构建镜像'
        progress(phase=phase)
        image = 'ai-life-managed:' + version
        command('docker', 'build', '-t', image, source, timeout=3600)
        phase = '核对应用和旧镜像'
        progress(phase=phase)
        info = container()
        previous = read(LIVE)
        expected = command('docker', 'image', 'inspect', '--format', '{{.Id}}', previous['services']['app']['image'])
        if expected != info['Image']:
            raise ValueError('deployment drift')
        env = dict(entry.split('=', 1) for entry in info['Config']['Env'] if '=' in entry)
        if env.get('AI_LIFE_MEDIA_DIR', MEDIA) != MEDIA or env.get('DATABASE_URL') or env.get('AI_LIFE_MODE') != 'personal':
            raise ValueError('nonstandard paths')
        mounts = {m['Destination']: Path(m['Source']) for m in info['Mounts']
                  if m['Destination'] == DATA or m['Destination'].startswith(DATA + '/')}
        if DATA not in mounts or set(mounts) - {DATA, MEDIA}:
            raise ValueError('nonstandard volume layout')
        for path in mounts.values():
            if not path.is_absolute() or not path.is_dir() or path.is_symlink() or ROOT.is_relative_to(path.resolve()):
                raise ValueError('unsafe volume source')
        tag = 'ai-life-rollback:' + job.name
        command('docker', 'tag', info['Image'], tag)
        previous['services']['app']['image'] = tag
        write(job / 'rollback.json', previous)
        write(job / 'manifest.json', dict(current=read(STATUS)['current'], target=version, image=info['Image']))
        phase = '停写并备份数据库和媒体'
        progress(phase=phase, recovery=job.name)
        old = previous
        compose('stop', '-t', '60', 'app')
        if command('docker', 'inspect', '--format', '{{.State.Running}}', info['Id']) != 'false':
            raise ValueError('still running')
        volumes = stage(mounts, job)
        candidate = read(LIVE)
        # Keep the socket and other explicitly configured non-data mounts.
        app = candidate['services']['app']
        extra = [v for v in app.get('volumes', []) if v['target'] not in (DATA, MEDIA)]
        app.update(image=image, volumes=extra + volumes)
        phase = '隔离迁移与健康检查'
        progress(phase=phase)
        expected = probe(image, volumes, job)
        if command('docker', 'image', 'inspect', '--format', '{{.Id}}', image) != expected:
            raise ValueError('candidate changed')
        phase = '切换应用'
        write(job / 'candidate.json', candidate)
        write(LIVE, candidate)
        compose('up', '--no-start', '--force-recreate', '--no-build', '--no-deps', '--pull', 'never', 'app')
        cid = compose('ps', '-aq', 'app')
        created = json.loads(command('docker', 'inspect', cid))[0]
        if created['Image'] != expected or created['State']['Status'] != 'created':
            raise ValueError('wrong cutover container')
        # From this durable boundary even a timed-out start may have served writes.
        progress(phase=phase, exposed=True)
        exposed = True
        command('docker', 'start', cid)
        wait_healthy(container, expected)
        progress(current=version, available=None, notes='', busy=False, phase='更新成功', result='更新成功')
    except Exception:
        result = phase + '失败'
        blocked = False
        if exposed:
            blocked = True
            result += '，可能已有写入，保留当前卷并锁定，需人工核对'
        elif old is not None:
            try:
                progress(phase=result + '，正在恢复旧镜像和原数据')
                start(old)
                result += '，已恢复原版本与数据'
            except Exception:
                blocked = True
                result += '，恢复失败，请管理员检查备份'
        progress(phase=result, result=result, busy=False, blocked=blocked)


def dispatch(request):
    with lock:
        status = read(STATUS)
        accepted = False
        version = request.get('version')
        if (isinstance(version, str) and SHA.fullmatch(version) and version == status.get('available')
                and not status['busy'] and not status.get('blocked')):
            progress(busy=True, phase='已确认，准备更新', recovery=None, exposed=False)
            threading.Thread(target=install, args=(version,)).start()
            accepted = True
        state = read(STATUS)
        return {k: state.get(k) for k in ['current', 'available', 'notes', 'busy', 'phase', 'result']} | {'accepted': accepted}


def app_process(pid, init_pid, uses_init):
    if not uses_init:
        return pid == init_pid
    # Docker init launches the CMD shell, which execs Node after migration.
    proc = Path('/proc') / str(pid)
    try:
        return (proc.joinpath('comm').read_text().strip() == 'node'
                and re.search(r'^PPid:\s+(\d+)$', proc.joinpath('status').read_text(), re.M)[1] == str(init_pid)
                and proc.joinpath('ns/pid').samefile(Path('/proc') / str(init_pid) / 'ns/pid'))
    except (OSError, TypeError):
        return False


def authorized(connection):
    pid, uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    info = container()
    return (pid > 0 and uid == 1000 and info['State']['Running']
            and info['State']['Pid'] > 0
            and app_process(pid, info['State']['Pid'], info['HostConfig'].get('Init'))
            and str(grp.getgrnam('ai-life-update').gr_gid)
            in (info['HostConfig']['GroupAdd'] or []))


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(3)
        try:
            if not authorized(self.connection):
                return
            request = json.loads(self.rfile.readline(256))
            if isinstance(request, dict):
                self.wfile.write(json.dumps(dispatch(request)).encode())
        except (ValueError, OSError, LookupError, subprocess.SubprocessError):
            pass


def monitor():
    while True:
        check()
        time.sleep(3600)


if __name__ == '__main__':
    os.umask(0o077)
    guard = (ROOT / 'service.lock').open('a')
    fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if not SHA.fullmatch(read(STATUS)['current']):
        raise ValueError('missing initial SHA')
    if read(STATUS)['busy']:
        progress(blocked=True, busy=False, phase='宿主更新中断，请核对恢复清单后解锁')
    RUN.mkdir(exist_ok=True)
    group = grp.getgrnam('ai-life-update')
    if group.gr_gid in (0, 1000) or group.gr_mem:
        raise ValueError('dedicated group required')
    os.chown(RUN, 0, group.gr_gid)
    RUN.chmod(0o750)
    address = RUN / 'update.sock'
    address.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(address), Handler) as server:
        os.chown(address, 0, group.gr_gid)
        address.chmod(0o660)
        threading.Thread(target=monitor, daemon=True).start()
        server.serve_forever()
