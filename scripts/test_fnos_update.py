from contextlib import closing
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock
import json
import struct
import io
if __package__:
    from . import fnos_update as u
else:
    import fnos_update as u

OLD, NEW = 'a' * 40, 'b' * 40


class Recovery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        env = patch.multiple(u, ROOT=root, LIVE=root / 'active.json', STATUS=root / 'status.json')
        env.start()
        self.addCleanup(env.stop)
        u.write(u.STATUS, dict(current=OLD, busy=False, available=NEW, phase='ready'))
        u.write(u.LIVE, {'services': {'app': {'image': 'original'}}})
        self.data = root / 'volume'
        self.data.mkdir()
        self.media = root / 'photos'
        self.media.mkdir()
        (self.media / 'photo').write_bytes(b'original')
        with closing(sqlite3.connect(self.data / 'personal.sqlite')) as db:
            db.execute('CREATE TABLE sample (name TEXT)')
            db.execute("INSERT INTO sample VALUES ('original')")
            db.commit()
        self.info = {'Id': 'id', 'Image': 'image-id', 'Config': {'Env': ['AI_LIFE_MODE=personal']},
                     'Mounts': [{'Source': str(self.data), 'Destination': u.DATA},
                                {'Source': str(self.media), 'Destination': u.MEDIA}]}

    def test_no_update_and_failed_fetch(self):
        with patch.object(u, 'command', return_value=OLD):
            u.check()
        self.assertIsNone(u.dispatch({})['available'])
        with patch.object(u, 'command', side_effect=OSError):
            u.check()
        self.assertIn('查版失败', u.dispatch({})['phase'])

    def test_mutex_and_version_binding(self):
        with patch.object(u.threading, 'Thread') as thread:
            self.assertFalse(u.dispatch({'version': 'c' * 40})['accepted'])
            self.assertTrue(u.dispatch({'version': NEW})['accepted'])
            self.assertFalse(u.dispatch({'version': NEW})['accepted'])
            thread.assert_called_once()

    def test_peer_identity(self):
        connection = Mock()
        info = {'State': {'Running': True, 'Pid': 42}, 'HostConfig': {'GroupAdd': ['45001']}}
        with patch.object(u.socket, 'SO_PEERCRED', 17, create=True), patch.object(u, 'container', return_value=info), \
             patch.object(u.grp, 'getgrnam', return_value=Mock(gr_gid=45001)), \
             patch.object(Path, 'read_text', return_value='node'), patch.object(Path, 'samefile', return_value=True), \
             patch.object(u.os, 'readlink', return_value='/usr/local/bin/node'):
            for pid, uid, allowed in [(42, 1000, True), (43, 1000, False), (42, 1001, False)]:
                connection.getsockopt.return_value = struct.pack('3i', pid, uid, 1000)
                self.assertEqual(u.authorized(connection), allowed)
            connection.getsockopt.return_value = struct.pack('3i', 42, 1000, 1000)
            info['HostConfig']['GroupAdd'] = []
            self.assertFalse(u.authorized(connection))

    def test_docker_init_peer(self):
        connection = Mock()
        connection.getsockopt.return_value = struct.pack('3i', 43, 1000, 1000)
        info = {'State': {'Running': True, 'Pid': 42}, 'HostConfig': {'Init': True, 'GroupAdd': ['45001']}}
        with patch.object(u.socket, 'SO_PEERCRED', 17, create=True), patch.object(u, 'container', return_value=info), \
             patch.object(u.grp, 'getgrnam', return_value=Mock(gr_gid=45001)), \
             patch.object(Path, 'read_text') as read, patch.object(Path, 'samefile') as same, \
             patch.object(u.os, 'readlink') as link, patch.object(u.sys, 'stderr', new_callable=io.StringIO) as log:
            node = '/usr/local/bin/node'
            for name, parent, init, namespace, exe, inode, allowed in [
                ('node', 42, 'docker-init', True, node, True, True),
                ('MainThread', 42, 'docker-init', True, node, True, True),
                ('sh', 42, 'docker-init', True, node, True, False),
                ('node', 42, 'docker-init', True, '/bin/sh', True, False),
                ('MainThread', 42, 'docker-init', True, '/tmp/SECRET/node', True, False),
                ('node', 42, 'docker-init', True, node, False, False),
                ('node', 41, 'docker-init', True, node, True, False),
                ('node', 42, 'sh', True, node, True, False),
                ('node', 42, 'docker-init', False, node, True, False),
            ]:
                with self.subTest(name=name, parent=parent, init=init, namespace=namespace, exe=exe, inode=inode):
                    read.side_effect = [f'PPid:\t{parent}\n', init, name]
                    same.side_effect = [namespace, inode]
                    link.return_value = exe
                    self.assertEqual(u.authorized(connection), allowed)
            link.assert_called_with(Path('/proc/43/exe'))
            read.side_effect = PermissionError('SECRET')
            self.assertFalse(u.authorized(connection))
            self.assertIn('Node executable mismatch', log.getvalue())
            self.assertNotIn('SECRET', log.getvalue())

    def test_handler_diagnostics(self):
        handler = Mock()
        with patch.object(u.sys, 'stderr', new_callable=io.StringIO) as log, \
             patch.object(u, 'authorized') as auth, patch.object(u, 'dispatch') as dispatch:
            auth.side_effect = OSError('SECRET')
            u.Handler.handle(handler)
            auth.side_effect = None
            auth.return_value = True
            for data in (b'SECRET', b'["SECRET"]', b'{"version":"SECRET"}'):
                handler.rfile.readline.return_value = data
                dispatch.side_effect = ValueError('SECRET')
                u.Handler.handle(handler)
            handler.wfile.write.assert_not_called()
            dispatch.side_effect = None
            dispatch.return_value = {'accepted': False}
            u.Handler.handle(handler)
            handler.wfile.write.assert_called_once_with(b'{"accepted": false}')
            for reason in ('authentication failed', 'invalid request', 'request processing failed', 'update declined'):
                self.assertIn(reason, log.getvalue())
            self.assertNotIn('SECRET', log.getvalue())

    def simulate(self, failure):
        real = u.command
        self.events = []
        self.info['State'] = {'Running': True, 'Health': {'Status': 'healthy'}}
        def fake(*args, **kwargs):
            if args[0] == 'cp':
                return real(*args, cwd=u.ROOT, **kwargs)
            self.events.append(args[1])
            if args[1] == failure:
                raise RuntimeError()
            if args[1] == 'image':
                return 'image-id'
            if args[1] == 'run':
                self.probe_args = args
                if failure == 'migration':
                    job = u.ROOT / u.read(u.STATUS)['recovery']
                    (job / 'media/photo').write_bytes(b'changed')
                    (job / 'data/personal.sqlite').write_bytes(b'bad migration')
                    raise RuntimeError()
                return 'c' * 64
            if args[1] == 'inspect':
                if args[-1] == 'id':
                    return 'false'
                if args[-1] == 'created':
                    return json.dumps([{'Image':'image-id','State':{'Status':'created'}}])
                if failure == 'health':
                    raise RuntimeError()
                return json.dumps([self.info])
            if args[1] == 'start' and failure == 'late':
                job = u.ROOT / u.read(u.STATUS)['recovery']
                with closing(sqlite3.connect(job / 'data/personal.sqlite')) as db:
                    db.execute("INSERT INTO sample VALUES ('new write')")
                    db.commit()
                raise TimeoutError()
            return NEW

        def compose(*args):
            self.events.append('compose-' + args[0])
            if args[0] == 'ps':
                return 'created'
            if args[0] == 'up' and '--no-start' in args and failure == 'create':
                raise RuntimeError()

        with patch.object(u, 'command', side_effect=fake), patch.object(u, 'compose', side_effect=compose), \
             patch.object(u, 'container', return_value=self.info):
            u.install(NEW)
        return u.read(u.STATUS)

    def test_late_start_keeps_writes(self):
        status = self.simulate('late')
        self.assertTrue(status['blocked'] and status['exposed'])
        self.assertFalse(u.dispatch({'version': NEW})['accepted'])
        app = u.read(u.LIVE)['services']['app']
        self.assertIn(NEW, app['image'])
        with closing(sqlite3.connect(Path(app['volumes'][0]['source']) / 'personal.sqlite')) as db:
            self.assertEqual(db.execute('SELECT name FROM sample').fetchall(), [('original',), ('new write',)])
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])

    def test_pull_build_failure(self):
        for failure in ['clone', 'build']:
            self.assertEqual(self.simulate(failure)['current'], OLD)
            self.assertEqual(u.read(u.LIVE)['services']['app']['image'], 'original')

    def test_deployment_drift(self):
        self.info['Image'] = 'different-id'
        self.assertIn('核对应用和旧镜像失败', self.simulate(None)['phase'])
        self.assertEqual(u.read(u.LIVE)['services']['app']['image'], 'original')

    def test_unexpected_media_mount(self):
        self.info['Mounts'][1]['Destination'] = u.DATA + '/other'
        self.assertIn('核对应用和旧镜像失败', self.simulate(None)['phase'])
        self.assertEqual(u.read(u.LIVE)['services']['app']['image'], 'original')

    def test_success(self):
        self.assertEqual(self.simulate(None)['current'], NEW)
        self.assertEqual(self.probe_args[self.probe_args.index('--network') + 1], 'none')
        self.assertNotIn('-p', self.probe_args)
        self.assertNotIn('/run/ai-life', str(self.probe_args))
        self.assertLess(self.events.index('rm'), self.events.index('compose-up'))
        self.assertLess(self.events.index('compose-up'), self.events.index('start'))
        self.assertIn(NEW, u.read(u.LIVE)['services']['app']['image'])

    def test_recovery(self):
        for failure in ['migration', 'health', 'create']:
            result = self.simulate(failure)
            self.assertEqual(result['current'], OLD)
            self.assertIn('已恢复', result['phase'])
            self.assertIn('rollback', u.read(u.LIVE)['services']['app']['image'])
            backup = u.ROOT / result['recovery']
            for data, media in [(self.data, self.media), (backup / 'backup-data', backup / 'backup-media')]:
                with closing(sqlite3.connect(data / 'personal.sqlite')) as db:
                    self.assertEqual(db.execute('SELECT name FROM sample').fetchall(), [('original',)])
                    self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                self.assertEqual((media / 'photo').read_bytes(), b'original')


if __name__ == '__main__':
    unittest.main()
