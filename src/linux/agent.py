#!/usr/bin/python3
"""Rootcamp agent.

Runs as root inside the Rootcamp virtual machine (systemd service
rootcamp-agent.service). It connects this Linux system with the Rootcamp
window on Windows over two virtio-serial ports: a direct line between
this virtual machine and the program, no network involved.

  org.rootcamp.ctl  messages in JSON, one per line: run a bash script as
                        root (the tutor's task setups and checks), open your
                        terminal, change its size, shut down
  org.rootcamp.tty  your terminal: keystrokes in, output out

Only the program that knows the secret in /etc/rootcamp/agent.token can
use it. When the program is gone for two minutes (for example after a crash),
the agent shuts the virtual machine down; create the file
/etc/rootcamp/no-watchdog to switch that off.

You are welcome to read this file. It uses nothing but Python's standard
library.
"""

import base64
import fcntl
import hmac
import json
import os
import re
import select
import signal
import struct
import subprocess
import sys
import termios
import threading
import time
import warnings

warnings.filterwarnings('ignore', category=DeprecationWarning)  # forkpty in a threaded program

VERSION = 1
CTL = '/dev/virtio-ports/org.rootcamp.ctl'
TTY = '/dev/virtio-ports/org.rootcamp.tty'
TOKEN_FILE = '/etc/rootcamp/agent.token'
NO_WATCHDOG = '/etc/rootcamp/no-watchdog'
WATCHDOG_FILE = '/etc/rootcamp/watchdog-seconds'   # test machines wait longer
GONE_AFTER = 120          # seconds without the program after it was connected
NEVER_CAME_AFTER = 900    # seconds without the program right after boot

PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
ROOT_ENV = {'PATH': PATH, 'HOME': '/root', 'USER': 'root', 'LOGNAME': 'root',
            'SHELL': '/bin/bash', 'LANG': 'C.UTF-8', 'TERM': 'dumb'}
USER_RE = re.compile(r'^[a-z_][a-z0-9_-]{0,31}$')
LANG_RE = re.compile(r'^[A-Za-z0-9_.@-]{1,40}$')
LOCALE_FILE = '/etc/default/locale'


def log(*parts):
    print(*parts, file=sys.stderr, flush=True)


def system_lang():
    """The system's language setting, as a login on the console gets it."""
    try:
        with open(LOCALE_FILE, encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line.startswith('LANG='):
                    value = line[5:].strip().strip('"\'')
                    if LANG_RE.match(value):
                        return value
    except OSError:
        pass
    return 'C.UTF-8'


def set_clock(now):
    """Set the system clock to the time of the Windows computer when it is off
    by more than two seconds (for example after Windows slept)."""
    try:
        now = float(now)
    except (TypeError, ValueError):
        return
    if not 1.6e9 < now < 4.1e9 or abs(time.time() - now) <= 2:
        return
    try:
        time.clock_settime(time.CLOCK_REALTIME, now)
        log('clock set to the time of the Windows computer')
    except (OSError, ValueError, OverflowError) as e:
        log('cannot set the clock:', e)


def b64(data):
    return base64.b64encode(data).decode('ascii')


def clamp(value, low, high, default):
    try:
        return max(low, min(high, int(value)))
    except (TypeError, ValueError):
        return default


class Port:
    """One virtio-serial port. read() returns bytes, b'' when nothing came
    in, or None while the program on Windows is not connected."""

    def __init__(self, path):
        self.path = path
        self.fd = None
        self.wlock = threading.Lock()

    def open(self):
        while self.fd is None:
            try:
                self.fd = os.open(self.path, os.O_RDWR | os.O_NONBLOCK | os.O_CLOEXEC)
            except OSError:
                time.sleep(1)

    def read(self, timeout):
        poller = select.poll()
        poller.register(self.fd, select.POLLIN)
        events = poller.poll(timeout * 1000)
        if not events:
            return b''
        mask = events[0][1]
        if mask & select.POLLIN:
            try:
                data = os.read(self.fd, 65536)
            except BlockingIOError:
                return b''
            except OSError:
                return None
            return data if data else None   # read() == 0: nobody on the other end
        return None if mask & select.POLLHUP else b''

    def write(self, data, timeout=5.0):
        with self.wlock:
            end = time.monotonic() + timeout
            view = memoryview(data)
            while view:
                try:
                    view = view[os.write(self.fd, view):]
                    continue
                except BlockingIOError:
                    pass
                except OSError:
                    return False
                left = end - time.monotonic()
                if left <= 0:
                    return False
                poller = select.poll()
                poller.register(self.fd, select.POLLOUT)
                events = poller.poll(min(left, 0.5) * 1000)
                if events and events[0][1] & select.POLLHUP and not events[0][1] & select.POLLOUT:
                    return False   # the program is not connected: drop it
            return True


class Agent:
    def __init__(self):
        self.ctl = Port(CTL)
        self.tty = Port(TTY)
        self.token = ''
        self.authed = False
        self.connected = False
        self.ever_connected = False
        self.since = time.monotonic()   # start of the current disconnected period
        self.jobs = {}
        self.jobs_lock = threading.Lock()
        self.session = None
        self.session_lock = threading.Lock()

    # ------------------------------------------------------------ plumbing --
    def send(self, obj):
        return self.ctl.write((json.dumps(obj, separators=(',', ':')) + '\n').encode())

    def read_token(self):
        try:
            with open(TOKEN_FILE, encoding='utf-8') as f:
                return f.read().strip()
        except OSError:
            return ''

    def run(self):
        self.ctl.open()
        self.tty.open()
        log('agent %d ready' % VERSION)
        threading.Thread(target=self.tty_input, daemon=True).start()
        buf = b''
        while True:
            data = self.ctl.read(1.0)
            if data is None:
                if self.connected:
                    log('the program disconnected')
                    self.connected = False
                    self.authed = False
                    self.since = time.monotonic()
                buf = b''
                self.watchdog()
                time.sleep(0.5)
                continue
            if not self.connected:
                self.connected = True
                self.ever_connected = True
                log('the program connected')
                self.send({'t': 'ready', 'v': VERSION})
            if not data:
                continue
            buf += data
            if len(buf) > 64 * 1024 * 1024:
                buf = b''
            while b'\n' in buf:
                line, buf = buf.split(b'\n', 1)
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    try:
                        self.handle(msg)
                    except Exception as err:   # keep serving whatever happens
                        log('error:', repr(err))

    def watchdog(self):
        if os.path.exists(NO_WATCHDOG):
            return
        limit = NEVER_CAME_AFTER
        if self.ever_connected:
            limit = GONE_AFTER
            try:
                with open(WATCHDOG_FILE, encoding='utf-8') as f:
                    limit = max(30, int(f.read().strip()))
            except (OSError, ValueError):
                pass
        if time.monotonic() - self.since > limit:
            log('the Rootcamp program is gone: shutting down')
            subprocess.run(['systemctl', '--no-block', 'poweroff'], check=False)
            self.since = time.monotonic()

    def handle(self, msg):
        kind = msg.get('t')
        if kind == 'hello':
            self.token = self.read_token() or self.token
            given = str(msg.get('token', '')).encode()
            self.authed = bool(self.token) and hmac.compare_digest(given, self.token.encode())
            self.send({'t': 'hello', 'ok': self.authed, 'v': VERSION})
            return
        if not self.authed:
            return
        if kind == 'exec':
            threading.Thread(target=self.run_exec, args=(msg,), daemon=True).start()
        elif kind == 'kill':
            with self.jobs_lock:
                proc = self.jobs.get(msg.get('id'))
            if proc:
                self.kill_group(proc)
        elif kind == 'tty-open':
            self.open_session(msg)
        elif kind == 'tty-resize':
            self.resize(msg)
        elif kind == 'tty-close':
            self.close_session()
        elif kind == 'ping':
            if 'now' in msg:
                set_clock(msg.get('now'))
            self.send({'t': 'pong', 'id': msg.get('id')})
        elif kind == 'poweroff':
            self.send({'t': 'poweroff'})
            subprocess.run(['systemctl', '--no-block', 'poweroff'], check=False)

    # ---------------------------------------------------- scripts as root --
    @staticmethod
    def kill_group(proc):
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except OSError:
            pass

    @staticmethod
    def feed(pipe, data):
        try:
            pipe.write(data)
            pipe.close()
        except OSError:
            pass

    def run_exec(self, msg):
        jid = msg.get('id')
        stream = bool(msg.get('stream'))
        timeout = msg.get('timeout')
        deadline = None
        if isinstance(timeout, (int, float)) and timeout > 0:
            deadline = time.monotonic() + timeout / 1000.0
        try:
            proc = subprocess.Popen(['/bin/bash', '-s'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, cwd='/root', env=dict(ROOT_ENV, LANG=system_lang()),
                                    start_new_session=True)
        except OSError as err:
            self.send({'t': 'exit', 'id': jid, 'code': 127, 'out': '', 'err': b64(str(err).encode())})
            return
        with self.jobs_lock:
            self.jobs[jid] = proc
        threading.Thread(target=self.feed, args=(proc.stdin, str(msg.get('script', '')).encode()),
                         daemon=True).start()
        out, err = [], []
        streams = {proc.stdout.fileno(): (1, out), proc.stderr.fileno(): (2, err)}
        poller = select.poll()
        for fd in streams:
            poller.register(fd, select.POLLIN)
        killed = False
        ended = None
        while streams:
            now = time.monotonic()
            if deadline is not None and now > deadline and not killed:
                self.kill_group(proc)
                killed = True
            if ended is None and proc.poll() is not None:
                ended = now
            if ended is not None and now - ended > 0.5:
                break   # something started in the background keeps the output open
            for fd, _ in poller.poll(200):
                try:
                    data = os.read(fd, 65536)
                except OSError:
                    data = b''
                if not data:
                    poller.unregister(fd)
                    del streams[fd]
                    continue
                which, sink = streams[fd]
                sink.append(data)
                if stream:
                    self.send({'t': 'out', 'id': jid, 'fd': which, 'd': b64(data)})
        try:
            code = proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.kill_group(proc)
            code = proc.wait()
        if code < 0:
            code = 128 - code   # killed by a signal: report it the way the shell does
        proc.stdout.close()
        proc.stderr.close()
        with self.jobs_lock:
            self.jobs.pop(jid, None)
        self.send({'t': 'exit', 'id': jid, 'code': code, 'timeout': killed,
                   'out': b64(b''.join(out)), 'err': b64(b''.join(err))})

    # ------------------------------------------------------ the terminal --
    def open_session(self, msg):
        user = str(msg.get('user', ''))
        if not USER_RE.match(user):
            self.send({'t': 'tty-exit', 'code': None, 'error': 'invalid user name'})
            return
        cols = clamp(msg.get('cols'), 10, 1000, 80)
        rows = clamp(msg.get('rows'), 2, 500, 24)
        lang = str(msg.get('lang') or '')
        if not LANG_RE.match(lang):
            lang = system_lang()
        self.close_session()
        env = {'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'LANG': lang,
               'ROOTCAMP': '1', 'PATH': PATH}
        pid, fd = os.forkpty()
        if pid == 0:   # the child: becomes the login of the learner
            try:
                fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
                os.execve('/bin/login', ['login', '-p', '-f', user], env)
            finally:
                os._exit(127)
        session = {'pid': pid, 'fd': fd, 'closed': False}
        with self.session_lock:
            self.session = session
        self.send({'t': 'tty-opened', 'pid': pid})
        threading.Thread(target=self.session_output, args=(session,), daemon=True).start()

    def session_output(self, session):
        fd, pid = session['fd'], session['pid']
        code = None
        drain_until = None
        while True:
            try:
                ready, _, _ = select.select([fd], [], [], 0.5)
            except (OSError, ValueError):
                break
            data = b''
            if ready:
                try:
                    data = os.read(fd, 65536)
                except OSError:
                    # EIO: no program has the terminal open right now. Either
                    # the session has ended, or login hangs up the terminal
                    # for a moment while it starts (vhangup) and opens it again.
                    data = b''
            if data and self.authed:
                self.tty.write(data, timeout=2.0)
            if code is None:
                try:
                    done, status = os.waitpid(pid, os.WNOHANG)
                    if done:
                        code = os.waitstatus_to_exitcode(status)
                except ChildProcessError:
                    code = -1
                if code is not None:
                    drain_until = time.monotonic() + 1.0   # pass on what is left
            if code is not None and (not data or time.monotonic() > drain_until):
                break
            if ready and not data:
                time.sleep(0.05)
        if code is None:   # the terminal broke while login still runs
            try:
                os.killpg(pid, signal.SIGKILL)
                _, status = os.waitpid(pid, 0)
                code = os.waitstatus_to_exitcode(status)
            except (OSError, ChildProcessError):
                pass
        if code == -1:
            code = None
        with self.session_lock:
            session['closed'] = True
            try:
                os.close(fd)
            except OSError:
                pass
            current = self.session is session
            if current:
                self.session = None
        if current:
            self.send({'t': 'tty-exit', 'code': code})

    def close_session(self):
        with self.session_lock:
            session, self.session = self.session, None
        if not session or session['closed']:
            return
        pid = session['pid']
        try:
            os.killpg(pid, signal.SIGHUP)   # like closing the window of a terminal
        except OSError:
            pass

        def finish():
            time.sleep(3)
            if not session['closed']:
                try:
                    os.killpg(pid, signal.SIGKILL)
                except OSError:
                    pass
        threading.Thread(target=finish, daemon=True).start()

    def resize(self, msg):
        rows = clamp(msg.get('rows'), 2, 500, 24)
        cols = clamp(msg.get('cols'), 10, 1000, 80)
        with self.session_lock:
            session = self.session
            if session and not session['closed']:
                try:
                    fcntl.ioctl(session['fd'], termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
                except OSError:
                    pass

    def tty_input(self):
        connected = False
        while True:
            data = self.tty.read(1.0)
            if data is None:
                if connected:
                    log('the terminal connection closed')
                    connected = False
                time.sleep(0.5)
                continue
            if not connected:
                log('the terminal connection opened')
                connected = True
            if not data or not self.authed:
                continue
            with self.session_lock:
                session = self.session
                fd = session['fd'] if session and not session['closed'] else None
            if fd is None:
                continue
            view = memoryview(data)
            try:
                while view:
                    view = view[os.write(fd, view):]
            except OSError:
                pass


if __name__ == '__main__':
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    Agent().run()
