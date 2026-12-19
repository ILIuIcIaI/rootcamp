'use strict';
// "Am I stuck?" - finds out what the learner's terminal is busy with when no
// prompt has come back for a while (a pager, an editor, a program waiting for
// input, a half-finished command line ...), so that the window can show how
// to get out. Uses /usr/local/lib/rootcamp/fg-query.sh inside Linux.

// Program names (as the kernel shows them, at most 15 characters) by group.
const PAGERS = new Set(['less', 'more', 'most', 'pager', 'man']);
const VIM = new Set(['vi', 'vim', 'vim.tiny', 'vim.basic', 'vim.nox', 'vim.gtk3', 'view', 'ex', 'rvim', 'vimdiff', 'nvim']);
const NANO = new Set(['nano', 'rnano', 'pico']);
const QUIT_Q = new Set(['top', 'htop', 'btop', 'atop', 'iotop', 'iftop', 'nload', 'mc', 'ncdu', 'tig', 'nmtui', 'alsamixer']);
const PASSWORD = new Set(['sudo', 'su', 'passwd', 'login', 'ssh', 'ssh-keygen', 'ssh-add', 'ssh-copy-id', 'gpg', 'newgrp', 'chsh', 'chfn', 'gpasswd', 'scp', 'sftp', 'rsync']);
const QUESTION = new Set(['rm', 'cp', 'mv', 'ln', 'apt', 'apt-get', 'aptitude', 'dpkg', 'adduser', 'deluser', 'addgroup', 'delgroup',
  'fdisk', 'gdisk', 'sfdisk', 'cfdisk', 'parted', 'mkfs', 'mke2fs', 'mkfs.ext4', 'mkfs.ext3', 'mkfs.ext2', 'mkfs.vfat', 'mkfs.xfs',
  'mkswap', 'cryptsetup', 'debconf', 'whiptail', 'dialog', 'tune2fs', 'e2fsck', 'fsck', 'fsck.ext4', 'ucf', 'shred', 'unzip']);
// interactive programs with a prompt of their own; others get the general tip (Ctrl+D)
const REPL = { python3: 'python', python: 'python', bc: 'bc', sqlite3: 'sqlite', node: '', irb: '', mysql: '', psql: '', ftp: 'ftp', telnet: 'telnet', nc: 'nc', netcat: 'nc', 'nc.openbsd': 'nc', 'nc.traditional': 'nc' };
const ENDLESS = new Set(['ping', 'ping4', 'ping6', 'tail', 'watch', 'yes', 'journalctl', 'dmesg', 'tcpdump', 'vmstat', 'iostat', 'sar', 'timeout', 'inotifywait']);

function parse(stdout) {
  const lines = String(stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.includes('GONE')) return { gone: true, procs: [] };
  if (lines.includes('SHELL')) return { shell: true, procs: [] };
  const procs = lines.filter((l) => l.startsWith('P ')).map((l) => {
    const [, comm, stdin, wait] = l.split(' ');
    return { comm, tty: stdin === 'tty', wait: wait === '1' };
  });
  return { procs };
}

// What to tell the learner: { kind, prog } or null. Kinds: continuation,
// pager, vim, nano, quit-q, password, question, repl, stdin, endless, running.
function classify(info) {
  if (!info || info.gone) return null;
  if (info.shell) return { kind: 'continuation', prog: 'bash' };
  const ps = info.procs;
  if (!ps.length) return null;
  const find = (set) => ps.find((p) => set.has(p.comm));
  let p;
  if ((p = find(PAGERS))) return { kind: 'pager', prog: ps.some((x) => x.comm === 'man') ? 'man' : p.comm === 'pager' ? 'less' : p.comm };
  if ((p = find(VIM))) return { kind: 'vim', prog: p.comm };
  if ((p = find(NANO))) return { kind: 'nano', prog: p.comm };
  if ((p = find(QUIT_Q))) return { kind: 'quit-q', prog: p.comm };
  const waiting = ps.filter((x) => x.wait);
  if ((p = waiting.find((x) => PASSWORD.has(x.comm)))) return { kind: 'password', prog: p.comm };
  if ((p = waiting.find((x) => QUESTION.has(x.comm)))) return { kind: 'question', prog: p.comm };
  if ((p = waiting.find((x) => Object.prototype.hasOwnProperty.call(REPL, x.comm)))) return { kind: 'repl', prog: p.comm, repl: REPL[p.comm] };
  if ((p = waiting.find((x) => x.tty))) return { kind: 'stdin', prog: p.comm };
  if ((p = find(ENDLESS))) return { kind: 'endless', prog: p.comm };
  return { kind: 'running', prog: ps[ps.length - 1].comm };
}

async function foreground(linux, shellPid) {
  if (!/^\d+$/.test(String(shellPid || ''))) return null;
  try {
    const r = await linux.runAsRoot(`bash /usr/local/lib/rootcamp/fg-query.sh ${shellPid}`, { timeout: 8000 });
    if (r.code !== 0) return null;
    return classify(parse(r.stdout));
  } catch (_) {
    return null;
  }
}

module.exports = { foreground, classify, parse };
