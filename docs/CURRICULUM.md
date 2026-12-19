# Curriculum

Rootcamp teaches Linux from zero to solid fundamentals ("Linux 101"): what
a system administrator or developer needs every day on a Linux server or
desktop. The reference syllabus is **LPI Linux Essentials 2.0** (exam 010-200),
extended by the practical core of LPIC-1, CompTIA Linux+ and the Linux
Foundation's LFCS where a beginner needs it (services, logs, SSH, storage).
Deliberately left out or only mentioned: X11 and desktops, SysV init and
runlevels, GRUB Legacy, net-tools (`ifconfig`, `netstat`), printing and mail
servers, LVM/RAID/SELinux/containers, subnetting arithmetic.

The order follows two principles: frequent and basic before rare and
advanced, and single commands before combinations (pipes, `sudo` + `apt`,
scripts). Every module ends with a review lesson.

## Overview

| # | Module (file) | Deutsch | English |
|---|---|---|---|
| | **Part 1 – First steps in the shell** | | |
| 01 | `01-first-steps` | Erste Schritte | First steps |
| 02 | `02-navigation` | Im Dateisystem bewegen | Finding your way around |
| 03 | `03-viewing-files` | Dateien ansehen und der Verzeichnisbaum | Reading files and the directory tree |
| 04 | `04-help` | Hilfe finden und Fehlermeldungen lesen | Getting help and reading error messages |
| 05 | `05-managing-files` | Dateien und Verzeichnisse verwalten | Managing files and directories |
| 06 | `06-editing` | Texte bearbeiten mit nano und vim | Editing text with nano and vim |
| | **Part 2 – Working with data** | | |
| 07 | `07-redirection` | Umleitungen und Pipes | Redirection and pipes |
| 08 | `08-text-tools` | Textwerkzeuge | Text tools |
| 09 | `09-shell-expansion` | Wie die Shell eine Befehlszeile liest | How the shell reads a command line |
| 10 | `10-grep-regex` | Text durchsuchen: grep und reguläre Ausdrücke | Searching text: grep and regular expressions |
| 11 | `11-finding-files` | Dateien finden | Finding files |
| 12 | `12-environment` | Variablen und Shell-Umgebung | Variables and the shell environment |
| | **Part 3 – The system** | | |
| 13 | `13-users-sudo` | Benutzer, Gruppen, root und sudo | Users, groups, root and sudo |
| 14 | `14-permissions` | Rechte und Besitz | Permissions and ownership |
| 15 | `15-links` | Links und Inodes | Links and inodes |
| 16 | `16-archives` | Archive, Kompression und Sicherung | Archives, compression and backups |
| 17 | `17-processes` | Prozesse, Signale und Jobs | Processes, signals and jobs |
| 18 | `18-packages` | Software verwalten | Managing software |
| 19 | `19-services-logs` | Dienste und Protokolle | Services and logs |
| | **Part 4 – Automation** | | |
| 20 | `20-scripts-basics` | Shell-Skripte I: Grundlagen | Shell scripts I: basics |
| 21 | `21-scripts-control` | Shell-Skripte II: Bedingungen, Schleifen, Funktionen | Shell scripts II: conditions, loops, functions |
| 22 | `22-scheduling` | Zeitgesteuerte Aufgaben | Scheduled tasks |
| | **Part 5 – Network, storage and the system underneath** | | |
| 23 | `23-networking` | Netzwerk-Grundlagen | Networking basics |
| 24 | `24-ssh` | SSH, Schlüssel und Dateiübertragung | SSH, keys and file transfer |
| 25 | `25-storage` | Speicherplatz, Datenträger und Dateisysteme | Disk space, disks and file systems |
| 26 | `26-under-the-hood` | Unter der Haube: Kernel, Geräte, Systemstart | Under the hood: kernel, devices, boot |
| 27 | `27-final-project` | Abschlussprojekt: ein kleiner Team-Server | Final project: a small team server |

A module has 3–7 lessons, a lesson 3–7 tasks (about 15–30 tasks per module).
The last lesson of every module is a review ("Wiederholung") that mixes the
module's skills with earlier ones and gives less guidance.

## Resources of each module

A learner may come back to any lesson at any time, and what one module set up
(a service, a timer, a user) may still exist while the learner works on
another. So every module has its **own** area. Setups create, reset and check only these, and nothing
else.

| # | Home folder | Users / groups | Ports, units, other |
|---|---|---|---|
| 01 | `~/welcome` | – | – |
| 02 | `~/campus` | – | – |
| 03 | `~/library` | – | background processes named `ll03-*` (a log writer for `tail -f`, ends by itself after 20 minutes) |
| 04 | `~/helpdesk` | – | – |
| 05 | `~/workshop` | – | – |
| 06 | `~/editing` | – | – |
| 07 | `~/streams` | – | – |
| 08 | `~/data` | – | – |
| 09 | `~/shell-lab` | – | – |
| 10 | `~/search` | – | – |
| 11 | `~/haystack` | – | – |
| 12 | `~/envlab`, `~/bin` | – | lines in `~/.bashrc`, `~/.bash_aliases`, `~/.profile` (only the module's own) |
| 13 | `~/accounts` | `alex`, `sam`, `kim`; group `support` | `/etc/sudoers.d/support` |
| 14 | `~/perms` | `robin`, `lee`; group `project` | `/srv/project` |
| 15 | `~/links` | – | – |
| 16 | `~/packing` | – | `/srv/backup-lab` |
| 17 | `~/jobs` | – | process names start with `ll17-` |
| 18 | `~/packages` | – | packages `tree`, `htop`, `jq`, `ncdu` (setups may purge them) |
| 19 | `~/services` | system user `quotes` | `quotes-web.service` on port **8019**, other units start with `ll19-` |
| 20 | `~/scripts`, `~/bin` (scripts) | – | – |
| 21 | `~/automation` | – | – |
| 22 | `~/cron-lab` | – | `/etc/cron.d/ll22-*`, learner crontab lines with `ll22`, units `ll22-*` |
| 23 | `~/net` | – | ports **8023**, **9023**; `/etc/hosts` lines ending in `# ll23` |
| 24 | `~/.ssh` (move aside only with `remove`), `~/transfer` | `deploy` | `openssh-server`, port **22**, second daemon port **2222**, `/etc/ssh/sshd_config.d/ll24-*.conf` |
| 25 | `~/disks` | – | images in `/srv/disks`, mount points `/mnt/ll25-*`, `/etc/fstab` lines with `ll25` |
| 26 | `~/kernel` | – | – |
| 27 | `~/team-project` | `mia`, `noah`, `eli`; group `team` | `/srv/team`, `nginx` on port **80**, `team-backup.*` units, `/var/backups/team` |

## The learning system

- **Debian 13 "trixie"** from the official cloud image
  (`debian-13-genericcloud-amd64`, downloaded once from cloud.debian.org at
  the first start), running in a QEMU virtual machine that lives in the
  program folder. QEMU uses the Windows Hypervisor Platform when that Windows
  feature is turned on (Linux is ready about 5 seconds after the start),
  otherwise software emulation (about half a minute); the app never changes Windows
  settings. Inside: real systemd as PID 1, a real boot (SeaBIOS, GRUB, the
  kernel in `/boot`), Debian's kernel for virtual machines (`uname -r` looks
  like `6.12.122+deb13-cloud-amd64`), host name `rootcamp`, a normal user
  in the group `sudo` (root's password is locked), `en_US.UTF-8` (English
  messages), umask `0002` in the learner's terminal (pam_umask with a private
  group per user; root and the agent's scripts have `0022`).
- A small agent runs as root inside the machine (`rootcamp-agent.service`,
  `/usr/local/lib/rootcamp/agent.py`): it runs the setups and checks and
  opens the learner's terminal. It talks to the app over virtio-serial ports,
  not over the network.
- Installed beyond the cloud image ("standard system utilities" of Debian):
  `man-db manpages bash-completion less nano vim-tiny file bc lsof psmisc
  procps xz-utils bzip2 zip unzip wget curl ca-certificates openssh-client
  iproute2 iputils-ping iputils-tracepath bind9-dnsutils netcat-openbsd
  python3 cron rsync acl tree openssh-server sudo locales nftables`.
  The cloud image already has the full `vim` package (`vi` and `vim` run
  `vim.basic`; `vimtutor` is there), besides `vim-tiny`.
  **Not** installed (learners install them in the lessons that need them,
  from the local package repository, see CONTENT-GUIDE 1.7):
  `htop`, `jq`, `ncdu`, `nginx`, `shellcheck`. `tree` is there
  from the start; module 18's setup removes it before the lesson that
  installs it. `openssh-server` (also part of the cloud image) is
  installed, so module 24 starts with the server already installed unless
  its setup removes it. `nftables` blocks the Windows computer itself.
- No access to Windows: no `/mnt/c`, no shared folders, no Windows programs,
  no Windows `PATH`.
- Things that work differently from a physical machine: one virtual disk
  (`/dev/vda`) that holds the system; the network is NAT through QEMU (the
  machine is `10.0.2.15`, the gateway `10.0.2.2`, DNS `10.0.2.3`), it is not
  reachable from Windows or other computers, and ICMP does not get through to
  the outside (`ping` to internet hosts gets no answer); the network is
  configured by netplan and systemd-networkd, `/etc/resolv.conf` belongs to
  systemd-resolved, and cloud-init writes `/etc/hosts` at boot
  (`manage_etc_hosts`); the system runs only while the app is open (services
  and timers too).
- Facts that matter for lessons: `useradd` gives new users `/bin/sh` unless
  `-s /bin/bash` is used (`adduser` is the friendly Debian tool); apt sources
  are in `/etc/apt/sources.list.d/*.sources` (deb822 format); there is no
  `/var/log/syslog` (journald only); `ls` is aliased to `ls --color=auto` by
  Debian's `.bashrc`, nothing else.

## Modules

Each module lists what it **must** teach (later modules rely on it), what is
only **nice to know** (in `more` or optional tasks), its lessons as a
suggestion, and the research notes in `_dev/research/research-curriculum.json`
(topic "M.."), which also contain task ideas.

### 01 First steps / Erste Schritte
- **Must:** what Linux is (kernel + tools + distribution; Debian; here in a
  virtual machine with a real Linux kernel); terminal vs shell (bash) vs
  command; reading the prompt
  `user@host:~$` (`$` user, `#` root, `~` home); Enter runs a command; simple
  commands `whoami`, `hostname`, `date`, `echo`, `uname`, `clear`;
  commands are case-sensitive; `command not found`; options and arguments
  (first contact: `uname -r`, `ls -l`); history with [[↑]]/[[↓]]; [[Tab]]
  completion; [[Ctrl+C]] aborts; programs that wait for input
  ([[Ctrl+D]] ends input); the `>` continuation prompt; exit status `$?`
  (0 = success); copy/paste in this terminal; the German keyboard
  ([[AltGr]] for `| ~ \ { } [ ] @`).
- **Nice:** [[Ctrl+R]], [[Ctrl+A]]/[[Ctrl+E]]/[[Ctrl+U]], [[Ctrl+L]],
  `;` to chain commands.
- **Research:** M01.

### 02 Finding your way around / Im Dateisystem bewegen
- **Must:** one tree from `/`, no drive letters, `/` as separator,
  case-sensitive names; home directory and `~`; working directory; `pwd`;
  `ls` with `-l -a -A -h -t -r -R -d -1`; hidden dotfiles; `cd` with
  absolute and relative paths, `..`, `.`, `~`, `-` and no argument; [[Tab]]
  for paths; names with spaces (quotes, backslash).
- **Nice:** `pushd`/`popd`, `ls --group-directories-first`, `cd ~user`.
- **Lessons:** where am I · moving around · absolute and relative paths ·
  `ls` options · hidden files · names with spaces · review (a maze).
- **Research:** M03.

### 03 Reading files and the directory tree / Dateien ansehen und der Verzeichnisbaum
- **Must:** `cat`, `less` (Space, b, `/search`, n, g/G, q), `head`/`tail -n`,
  `tail -f` (stop with [[Ctrl+C]]), `wc`, `file` (type does not depend on the
  extension), `stat`; text vs binary; the directory tree (FHS): `/etc`,
  `/home`, `/root`, `/var/log`, `/var`, `/tmp`, `/usr/bin`, `/usr/sbin`,
  `/usr/share`, `/usr/local`, `/opt`, `/dev`, `/proc`, `/sys`, `/boot`,
  `/mnt`, `/media`; `/bin` is a link to `/usr/bin`; "everything is a file".
- **Nice:** `more`, `od`/`hexdump`, `zless`.
- **VM:** `/boot` holds the real kernel (`vmlinuz-…-cloud-amd64`), the
  initramfs and GRUB's files.
- **Lessons:** whole files (`cat`, `less`) · beginnings and ends (`head`,
  `tail`, `tail -f`) · what is in a file (`wc`, `file`, `stat`) · a tour
  through the tree · review.
- **Research:** M04.

### 04 Getting help and reading error messages / Hilfe finden und Fehlermeldungen lesen
- **Must:** syntax `command [options] [arguments]`; short options, combined
  (`-la`), long options (`--all`), options with values (`-n 5`,
  `--lines=5`), `--`; `--help`; `man` (navigation, sections NAME, SYNOPSIS,
  DESCRIPTION, OPTIONS, EXAMPLES; `[ ]` and `...` in SYNOPSIS; section
  numbers 1/5/8, `man 5 passwd`); `help` for builtins; `type`, `type -a`,
  `which`, `command -v`; `whatis`, `apropos` (`man -k`); `/usr/share/doc`;
  anatomy of error messages (program: object: reason) and the common ones
  (`No such file or directory`, `Permission denied`, `Is a directory`,
  `Not a directory`, `File exists`, `Directory not empty`, `missing operand`,
  `invalid option`, `command not found`); exit status `$?` (0, 1, 2, 126,
  127, 130).
- **Nice:** `info`, `tldr` (not installed), German man pages.
- **Lessons:** how a command is built · `--help` · man pages · finding the
  right command (`apropos`, sections) · builtins and `type` · reading error
  messages and `$?` · review.
- **Research:** M02, plus the pitfalls research on error messages.

### 05 Managing files and directories / Dateien und Verzeichnisse verwalten
- **Must:** `mkdir` (`-p`), `touch`, `cp` (`-r`, `-i`, `-v`), `mv` (move
  and rename, `-i`, `-n`), `rm` (`-r`, `-i`; `-f` with care), `rmdir`;
  files are overwritten without warning; there is no trash; wildcards
  `* ? [abc] [!abc] [0-9]` (expanded by the shell, dotfiles not matched);
  brace expansion `{a,b}` `{1..5}`; check a wildcard with `ls`/`echo`
  before `rm`.
- **Nice:** `cp -a`, `cp -u`, `mv -b`, `install -d`.
- **Lessons:** creating · copying · moving and renaming · deleting safely ·
  wildcards · brace expansion · review.
- **Research:** M05.

### 06 Editing text with nano and vim / Texte bearbeiten mit nano und vim
- **Must:** nano fully (open/create, [[Ctrl+O]] save, [[Ctrl+X]] exit,
  [[Ctrl+W]] search, [[Ctrl+\]] replace, [[Ctrl+K]]/[[Ctrl+U]] cut/paste,
  [[Ctrl+_]] go to line, [[Alt+U]] undo; the `^` and `M-` notation); vim
  (the image has the full `vim`, started as `vi` or `vim`; `vimtutor` is
  there for those who want more) at survival level: modes, `i`,
  [[Esc]], `:w`, `:q`, `:wq`, `:q!`, `x`, `dd`, `u`, `/pattern`, `:NUMBER`;
  make a backup copy before editing (`cp file file.bak`).
- **Nice:** `:%s/old/new/g`, `.vimrc`, `.nanorc`, Debian's `editor` command.
- **Tests:** editors cannot run in tests; pass tests produce the same file
  content non-interactively.
- **Lessons:** nano basics · searching, replacing and cutting in nano ·
  getting out of vim · editing in vim · review (repair a configuration file).
- **Research:** M06.

### 07 Redirection and pipes / Umleitungen und Pipes
- **Must:** stdin/stdout/stderr (0/1/2); `>`, `>>`, `2>`, `2>&1`, `&>`,
  `<`; `|`; `tee` and `tee -a`; `/dev/null`; order matters
  (`cmd > f 2>&1`); `sort f > f` empties `f`; exit status of a pipeline;
  output changes when it does not go to a terminal (one name per line, no
  colours).
- **Nice:** here-documents (`<<EOF`), here-strings, `set -o noclobber`.
- **Lessons:** output into a file · error output · input from a file · pipes
  · `tee` · traps · review.
- **Research:** M07.

### 08 Text tools / Textwerkzeuge
- **Must:** `wc`, `sort` (`-n -r -k -t -u -h`), `uniq` (`-c -d`, needs sorted
  input), `cut` (`-d -f`, `-c`), `tr` (case, `-d`, `-s`), `diff` (`-u`),
  `sha256sum` (and `-c`), `sed 's/a/b/g'` (basic), `awk '{print $2}'` and
  `-F` (basic).
- **Nice:** `paste`, `comm`, `column -t`, `sort -V`, `shuf`, `nl`.
- **Lessons:** counting and sorting · counting duplicates · columns · changing
  characters · comparing files · first steps with sed and awk · review
  (analyse a log).
- **Research:** M08.

### 09 How the shell reads a command line / Wie die Shell eine Befehlszeile liest
- **Must:** the shell (not the program) expands before running: braces,
  `~`, variables, command substitution `$(...)`, arithmetic `$((...))`,
  word splitting, wildcards; preview with `echo`; a wildcard without match
  stays literal; quoting: `'...'` literal, `"..."` keeps `$` and `$(...)`,
  backslash; simple shell variables (`NAME=value`, no spaces; `$NAME`,
  `${NAME}`); always quote `"$var"`; names that start with `-`
  (`rm -- -x`, `./-x`).
- **Nice:** `set -x`, `printf %q`, `shopt nullglob/dotglob/globstar`,
  `${var:-default}`, `${#var}`.
- **Lessons:** see what the shell sees (`echo`) · quoting · variables ·
  command substitution and arithmetic · wildcards in detail · tricky names ·
  review.
- **Research:** M09.

### 10 Searching text: grep and regular expressions / Text durchsuchen: grep und reguläre Ausdrücke
- **Must:** `grep` with `-i -v -n -c -w -l -r -o -E -F -A/-B/-C`; quote
  patterns; regular expressions `.` `*` `^` `$` `[abc]` `[^abc]` `[0-9]`
  `[[:digit:]]` `[[:space:]]`, escaping `\.`; extended: `+ ? {n,m} | ( )`;
  `egrep`/`fgrep` are obsolete.
- **Nice:** back-references, `grep -P`, `zgrep`.
- **Lessons:** finding lines · useful options · searching many files ·
  anchors and character classes · extended expressions · review (find the
  cause in a log).
- **Research:** M10.

### 11 Finding files / Dateien finden
- **Must:** `find` with `-name`/`-iname` (quoted), `-type f/d/l`, `-size`
  (`+1M`, `-10k`, rounding), `-mtime`/`-mmin`, `-newer`, `-user`/`-group`,
  `-empty`, `-maxdepth`; actions `-print`, `-ls`,
  `-exec … {} +` / `\;`, `-delete` (last, test with `-print` first); `!`,
  `-o`, parentheses; `2>/dev/null`; `-print0` with `xargs -0`; `xargs`;
  `which`, `type -a`, `command -v`, `whereis` (recap from 04).
- **Nice:** `locate`/`plocate` (not installed), `-printf`, `-newermt`, `-prune`;
  `-perm` only as a pointer (permissions come in module 14).
- **Lessons:** by name · by type, size and age · actions · combining
  conditions · `xargs` · review.
- **Research:** M11.

### 12 Variables and the shell environment / Variablen und Shell-Umgebung
- **Must:** shell vs environment variables, `export`, `unset`, `env`/
  `printenv`; `HOME USER PWD SHELL PATH LANG EDITOR PS1 HISTSIZE`; how
  commands are found via `PATH` (why `./script` is needed – problem first);
  own commands in `~/bin` (Debian's `~/.profile` adds `~/bin` and
  `~/.local/bin` when they exist, at the next login); `VAR=x cmd`;
  `alias`/`unalias`, `~/.bash_aliases`; startup files `~/.profile` (login),
  `~/.bashrc` (interactive), `/etc/profile`, `/etc/bash.bashrc`; `source`;
  history: `!!`, `!n`, [[Ctrl+R]], `HISTSIZE`, `HISTCONTROL`; locale
  (`LANG`, `LC_ALL`).
- **Nice:** customising `PS1`, functions in `.bashrc`.
- **Lessons:** variables and `export` · the environment and `PATH` · own
  commands · aliases · startup files · history · review.
- **Research:** M12.

### 13 Users, groups, root and sudo / Benutzer, Gruppen, root und sudo
- **Must:** root (UID 0), system accounts, normal users (UID ≥ 1000),
  `nobody`; `/etc/passwd`, `/etc/group`, `/etc/shadow` (fields; root only);
  `id`, `whoami`, `groups`, `getent`, `who`, `w`, `last`; `sudo` (your own
  password, the first-use lecture), `sudo -l`, `sudo -i`, `sudo -u`,
  `su -`; root's password is locked here and admins are in the group `sudo`
  (Debian; on Fedora the group is `wheel`); `visudo`, `/etc/sudoers.d`;
  `adduser` vs `useradd -m -s /bin/bash`; `passwd` (set, `-l`, `-S`);
  `usermod -aG` (without `-a` you lose groups), `gpasswd -d`; `deluser`/
  `userdel -r`; `addgroup`/`groupadd`; new group membership needs a new
  login; `sudo echo x > file` fails → `echo x | sudo tee file`.
- **Lessons:** who am I · `sudo` · a root shell and back · creating users ·
  groups · passwords and locked accounts · sudo rights · review.
- **Research:** M13.

### 14 Permissions and ownership / Rechte und Besitz
- **Must:** reading `ls -l`; `r w x` on files vs directories; `chmod`
  symbolic (`u+x`, `go-w`, `o=`, `a+r`) and octal (600, 644, 640, 700, 750,
  755); `chown user:group`, `chgrp`, `-R` with care; `umask` (in the learner's terminal 0002);
  why `chmod 777` is wrong; setgid on directories (shared group folders);
  sticky bit (`/tmp`); setuid (`passwd`); `stat -c '%A %a %U %G'`;
  finding files by permissions (`grep` on `ls -l`, or `find -perm`).
- **Nice:** ACLs (`setfacl`, `getfacl`), `chattr`.
- **Lessons:** reading permissions · `chmod` with letters · `chmod` with
  numbers · permissions on directories · owner and group · `umask` · shared
  folders and special bits · review.
- **Research:** M14.

### 15 Links and inodes / Links und Inodes
- **Must:** inode vs name; `ls -i`, `stat`; hard links (`ln`; same inode,
  same file system, not for directories); symbolic links (`ln -s`; store a
  path, can dangle, cross file systems); relative vs absolute targets;
  `readlink`, `readlink -f`, `realpath`; deleting a link vs its target;
  `find -type l`, `find -xtype l`; links in the real system (`/bin`,
  `/etc/alternatives`).
- **Nice:** `update-alternatives`, `ln -sf`, `df -i`.
- **Lessons:** inodes · hard links · symbolic links · relative links ·
  broken links · links in the system · review.
- **Research:** M15.

### 16 Archives, compression and backups / Archive, Kompression und Sicherung
- **Must:** archive vs compression; `tar` `-c -x -t -f -v -z -j -J -C`, one
  member, `--exclude`; `gzip`/`gunzip` (`-k`), `bzip2`, `xz`, `zcat`/
  `zless`/`zgrep`; `zip`/`unzip`; tar stores relative paths; `rsync -a`
  (trailing slash!), `-n`, `--delete` with care; a backup on the same disk is
  not a backup; test restores.
- **Lessons:** creating and listing archives · extracting · compression ·
  zip · `rsync` · review (backup and restore).
- **Research:** M16.

### 17 Processes, signals and jobs / Prozesse, Signale und Jobs
- **Must:** program vs process; PID, PPID, PID 1 (systemd); `ps aux`,
  `ps -ef`, `ps -u`, `ps -o …`, `ps --forest`, `pstree`; `top` (P, M, k, q);
  `pgrep -a/-f`; `kill` (TERM default, KILL, HUP, INT, STOP/CONT), `kill -l`,
  `pkill`, `killall`; TERM before KILL; jobs: `&`, [[Ctrl+Z]], `jobs`, `fg`,
  `bg`; `nohup`, `disown`; `nice`, `renice`; `free -h`, `uptime` and load;
  `/proc/PID`.
- **Lessons:** looking at processes · finding processes · signals · jobs ·
  keeping things running · resources and priorities · review.
- **Research:** M18.

### 18 Managing software / Software verwalten
- **Must:** package, repository, dependency, signed lists; `apt update` vs
  `upgrade` vs `full-upgrade`; `apt install/remove/purge/autoremove`; `apt
  search/show`; `apt list --installed/--upgradable`; `apt policy`; `dpkg -l
  -L -S -s`; a local `.deb` (`apt download`, `apt install ./x.deb`); sources
  in `/etc/apt/sources.list.d/*.sources` (components `main contrib non-free
  non-free-firmware`, suites `trixie`, `trixie-updates`,
  `trixie-security`); logs in `/var/log/apt/history.log` and
  `/var/log/dpkg.log`; `apt` for people, `apt-get` in scripts; other
  distributions (`dnf`, `pacman`, `zypper`), Flatpak/Snap in one table.
- **Lessons:** installing (`tree`) · searching and inspecting · removing ·
  what belongs to which package (`dpkg`) · a single `.deb` · sources and
  logs · review.
- **Research:** M19.

### 19 Services and logs / Dienste und Protokolle
- **Must:** daemon; systemd as PID 1; unit types; `systemctl status, start,
  stop, restart, reload, enable, disable, enable --now, is-active,
  is-enabled, list-units --type=service, --failed, list-unit-files, cat,
  edit, daemon-reload`; unit file locations and drop-ins; a minimal
  `.service` file (`ExecStart`, `User`, `Restart`, `WantedBy`); `journalctl
  -u -f -n -b -p --since --no-pager`, `logger`; logs in Debian 13
  (journald, `/var/log/apt`, no syslog file); VM: services run only while
  Rootcamp is open.
- **Lessons:** what a service is · starting, stopping, enabling · your own
  service · a broken service · the journal · review.
- **Research:** M20.

### 20 Shell scripts I / Shell-Skripte I
- **Must:** script file, shebang (`#!/bin/bash`, `#!/usr/bin/env bash`),
  comments; running with `bash script`, `./script` (needs r and x), by name
  from `PATH` (`~/bin`); variables and quoting; `$0 $1… $# "$@"`; `read -p`;
  `$(...)`; exit status, `exit N`, `true`/`false`, `&&`, `||`; a simple
  `if [ … ]`; `echo` vs `printf`; errors to stderr (`>&2`); `bash -x`;
  `sh` (dash) vs bash; Windows line endings (`cannot execute: required file
  not found`); `shellcheck` (installed with apt in the lesson).
- **Lessons:** the first script · arguments · exit status · input and output ·
  debugging · typical traps · review.
- **Research:** M17.

### 21 Shell scripts II / Shell-Skripte II
- **Must:** `test`/`[ ]` vs `[[ ]]`; file tests `-e -f -d -L -r -w -x -s`;
  string tests `= != -z -n`; numeric `-eq -ne -lt -le -gt -ge`; `if/elif/
  else`; `case`; `for` over lists, wildcards and `{1..10}`; `while IFS= read
  -r line`; `until`; `break`/`continue`; functions, `local`, `return` vs
  `exit`; `$(( ))` and `(( ))`; commands as conditions (`if grep -q`); never
  parse `ls`.
- **Nice:** arrays, `getopts`, `trap`, `mktemp`.
- **Lessons:** conditions · if/elif/else · case · for · while read ·
  functions · review (a small tool).
- **Research:** M21.

### 22 Scheduled tasks / Zeitgesteuerte Aufgaben
- **Must:** the cron daemon; `crontab -e/-l/-r`; the five fields, `*`, lists,
  ranges, steps, `@reboot`, `@daily`; cron's small environment (absolute
  paths, `%` must be escaped, output to a log); `/etc/crontab` and
  `/etc/cron.d` (user field); `/etc/cron.daily` etc. and `run-parts` (no dots
  in file names); systemd timers (`.timer` + `.service`, `OnCalendar=`,
  `OnBootSec=`, `OnUnitActiveSec=`, `Persistent=`), `systemctl
  list-timers`, `systemd-analyze calendar`; VM: jobs run only while Rootcamp
  is open (`Persistent=` catches up after the next start).
- **Tests:** never wait for minutes; check the schedule's meaning.
- **Lessons:** the crontab format · your own crontab · system-wide jobs ·
  traps in cron · systemd timers · review.
- **Research:** M22.

### 23 Networking basics / Netzwerk-Grundlagen
- **Must:** IPv4/IPv6 basics, prefixes (`/24`), private ranges, loopback;
  `ip addr`, `ip link`, `ip route` (default gateway); DNS: `/etc/hosts`,
  `/etc/resolv.conf`, `/etc/nsswitch.conf`, `getent hosts`, `dig`, `host`;
  `ping -c`, `tracepath`; ports and sockets: `ss -tulpn`, `/etc/services`;
  a web server (`python3 -m http.server`), `curl` (`-I -o -L`), `wget`,
  `nc`; `hostname`, `hostname -I`.
- **VM:** NAT through QEMU (`10.0.2.15`, gateway `10.0.2.2`, DNS
  `10.0.2.3`); `ping` gets no answer from internet hosts, so teach it with
  `localhost` and the gateway; `/etc/resolv.conf` belongs to
  systemd-resolved, `/etc/hosts` is written by cloud-init at boot (check
  that the module's own lines survive a restart); there is no second
  machine, so the "other computer" is `localhost`.
- **Lessons:** addresses · routes · names and DNS · is it reachable? · ports
  and sockets · HTTP from the command line · review (troubleshooting).
- **Research:** M23.

### 24 SSH, keys and file transfer / SSH, Schlüssel und Dateiübertragung
- **Must:** client/server, port 22; installing `openssh-server`;
  `ssh user@host [command]` (to `localhost`); host keys and
  `~/.ssh/known_hosts`; `ssh-keygen -t ed25519` (passphrase),
  public/private key; `ssh-copy-id`, `~/.ssh/authorized_keys` and permissions
  (700/600); `~/.ssh/config`; `scp`, `sftp`, `rsync -e ssh`;
  `/etc/ssh/sshd_config` and `sshd_config.d/*.conf`; `sshd -t`, `sshd -T`;
  `PasswordAuthentication no`, `PermitRootLogin no`; reload vs restart; do
  not lock yourself out.
- **Nice:** `ssh-agent`, `ssh-add`, port forwarding.
- **Lessons:** the SSH server · the first connection · keys · client
  configuration · copying files · server configuration · review.
- **Research:** M24.

### 25 Disk space, disks and file systems / Speicherplatz, Datenträger und Dateisysteme
- **Must:** block device, partition, file system, mount point; `lsblk -f`,
  `blkid`, `findmnt`, `df -h -T -i`, `du -sh`, `du -h --max-depth=1 | sort
  -h`; `mount`/`umount` (`-o ro`, loop), "target is busy"; `/etc/fstab`
  (UUID/LABEL, options, `nofail`), test with `mount -a` and `findmnt
  --verify`; `mkfs.ext4 -L`; MBR vs GPT; partitioning an image file
  (`fdisk`/`sfdisk`, `losetup -P`).
- **VM:** one virtual disk (`/dev/vda`) that holds the system – lessons
  never partition or format it; practise with image files and loop devices.
- **Lessons:** where the space goes · block devices · a file system on an
  image · mounting at boot (fstab) · partitions · review ("disk full").
- **Research:** M25.

### 26 Under the hood / Unter der Haube
- **Must:** kernel vs user space vs distribution; system calls (idea);
  `/dev` (block and character devices), `/dev/null`, `/dev/zero`,
  `/dev/urandom`; `/proc` (`cpuinfo`, `meminfo`, PID folders, `/proc/sys`)
  and `/sys`; `lscpu`, `free`, `uname -r`; `lsmod`, `modinfo` (idea);
  `dmesg`/`journalctl -k`; `sysctl`; the boot chain (firmware → boot loader
  → kernel and initramfs → systemd → targets → services → login) – the
  virtual machine boots for real (SeaBIOS, GRUB), so `/boot`,
  `journalctl -b` and `systemd-analyze` can be explored here; UEFI and
  Secure Boot only as labelled sample output from a physical machine;
  `systemctl get-default`, targets.
- **Lessons:** kernel and user space · devices · `/proc` and `/sys` · kernel
  messages and modules · how a computer starts · review.
- **Research:** M26.

### 27 Final project: a small team server / Abschlussprojekt: ein kleiner Team-Server
- **Only stage D/E tasks**, checked by the final state: users and a group, a
  shared folder with setgid, `nginx` serving the team page, key-only SSH for
  one user, a backup script (tar + `logger`) run by a timer or cron, and
  troubleshooting (a page that returns 403, a service that does not start).
- **Research:** capstone in the curriculum research.
