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
import sys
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


def reject(reason):
    # Only constant diagnostics, never request data, proc contents or exception text.
    print(f'ai-life-update: {reason}', file=sys.stderr, flush=True)
    return False


def app_process(pid, init_pid, uses_init):
    proc = Path('/proc') / str(pid)
    init = Path('/proc') / str(init_pid)
    try:
        if uses_init:
            parent = re.search(r'^PPid:[ \t]+([0-9]+)$', (proc / 'status').read_text(), re.M)
            if not parent or parent[1] != str(init_pid) or (init / 'comm').read_text().strip() != 'docker-init':
                return reject('unexpected parent')
            if not (proc / 'ns/pid').samefile(init / 'ns/pid'):
                return reject('PID namespace mismatch')
        elif pid != init_pid:
            return reject('unexpected app PID')
        if (proc / 'comm').read_text().strip() not in ('node', 'MainThread'):
            return reject('unexpected process name')
        # Match the running inode against the official Node image, even if argv[0] is spoofed.
        exe = proc / 'exe'
        if os.readlink(exe) != '/usr/local/bin/node' or not exe.samefile(init / 'root/usr/local/bin/node'):
            return reject('Node executable mismatch')
        return True
    except (OSError, ValueError):
        return reject('cannot verify process identity')


def authorized(connection):
    pid, uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if pid <= 0 or uid != 1000:
        return reject('invalid peer credentials')
    info = container()
    if not info['State']['Running'] or info['State']['Pid'] <= 0:
        return reject('app unavailable')
    gid = grp.getgrnam('ai-life-update').gr_gid
    if gid in (0, 1000) or str(gid) not in (info['HostConfig']['GroupAdd'] or []):
        return reject('invalid update group')
    return app_process(pid, info['State']['Pid'], info['HostConfig'].get('Init'))


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        failure = 'authentication failed'
        try:
            self.connection.settimeout(3)
            if not authorized(self.connection):
                return
            failure = 'invalid request'
            request = json.loads(self.rfile.readline(256))
            if not isinstance(request, dict):
                reject(failure)
                return
            failure = 'request processing failed'
            response = dispatch(request)
            if 'version' in request and not response['accepted']:
                reject('update declined')
            self.wfile.write(json.dumps(response).encode())
        except (ValueError, TypeError, OSError, LookupError, struct.error, subprocess.SubprocessError):
            reject(failure)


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
