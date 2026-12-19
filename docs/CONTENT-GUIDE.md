# Writing lessons for Rootcamp

This guide is for everyone who writes or reviews course content. The course
lives in `content/*.yaml`, one file per module. The app loads them in file-name
order (`01-…`, `02-…`). Which module teaches what is planned in
[CURRICULUM.md](CURRICULUM.md); read it before you write a module.

The promise of Rootcamp is: **a real Linux, real commands, and checks that
accept every correct way.** Every rule below serves that promise. The teaching
rules in section 2 come from research on how people learn command-line skills
(worked examples, hint ladders, outcome feedback, spaced practice); the numbers
are starting points, not laws.

---

## 1. File format

```yaml
id: files                        # stable id (progress is stored by id) – never rename
title:       { de: Dateien und Verzeichnisse, en: Files and directories }
description: { de: "Ein Satz für die Kursübersicht.", en: "One sentence for the course overview." }
lessons:
  - id: mkdir                    # unique inside the module
    title: { de: Verzeichnisse anlegen, en: Creating directories }
    explain:                     # Markdown (see 1.2); shown above the tasks
      de: |
        …
      en: |
        …
    more:                        # optional: background, collapsed under "Mehr dazu"
      de: …
      en: …
    reference:                   # entries for Help → Command reference
      - { cmd: "mkdir DIR", de: "legt ein Verzeichnis an", en: "creates a directory" }
      - { cmd: "mkdir -p A/B/C", de: "legt auch fehlende Elternverzeichnisse an", en: "also creates missing parent directories" }
    glossary:                    # optional: terms for Help → Glossary
      - { term: directory, de: "Verzeichnis (unter Windows: Ordner).", en: "A container for files (on Windows: folder)." }
    setup: |                     # optional bash, runs as root when the lesson starts
      fresh_dir "$LL_HOME/garden"
    tasks:
      - id: first-dir            # unique inside the lesson
        goal:                    # Markdown: WHAT to achieve
          de: …
          en: …
        setup: |                 # optional bash, runs as root when this task starts
          …
        objectives:              # what is checked; shown as a checklist
          - text: { de: "`~/garden/beds` ist ein Verzeichnis", en: "`~/garden/beds` is a directory" }
            check: test -d "$LL_HOME/garden/beds"
          - text: { de: "Wie viele Dateien liegen in `/etc/apt`?", en: "How many files are in `/etc/apt`?" }
            answer: true         # checked against the answer field (max. ONE per task)
            check: answer_is_number "$(find /etc/apt -maxdepth 1 -type f | wc -l)"
        feedback:                # optional: typical mistakes, see 1.4
          - when: test -d "$LL_HOME/garden/Beds"
            de: "Es gibt `~/garden/Beds` – Linux unterscheidet Groß- und Kleinschreibung."
            en: "There is `~/garden/Beds` – Linux is case-sensitive."
        hints:                   # the hint ladder, see rule 2.9
          - { de: …, en: … }
          - { de: …, en: … }
        solution:
          commands: |            # one good solution, exactly as it would be typed
            mkdir ~/garden/beds
          note: { de: …, en: … } # what each part does; other ways
        debrief: { de: …, en: … } # shown after success: why, another way, a pitfall
        review: false            # optional: never pick this task for review sessions
        tests:                   # only for tools/test-content.js – never shown
          pass:
            - run: mkdir ~/garden/beds
            - run: cd garden && mkdir beds
          fail:
            - run: touch ~/garden/beds
            - run: mkdir ~/garden/Beds
              feedback: 0        # this mistake must show feedback[0]
```

### 1.1 Placeholders

`{user}` and `{home}` in any text are replaced by the learner's user name and
home directory (for example `/home/anna`).

### 1.2 Markdown

Paragraphs, `# headings` (use `##`/`###` sparingly), `- lists`, `1. lists`,
`` `code` ``, `**bold**`, `*italic*`, code blocks with three back-ticks,
simple `| tables |`, `> notes`, keys as `[[Ctrl+C]]` or `[[Tab]]`, and plain
`https://…` links. Nothing else – HTML is shown as text.

**Key names are English, in both languages.** Always write `[[Ctrl+C]]`,
`[[Shift+Tab]]`, `[[Alt+U]]`, `[[PageUp]]`, `[[PageDown]]`, `[[Space]]`,
`[[Enter]]`, `[[Esc]]`, `[[Backspace]]`, `[[↑]]` – in the German text, too.
The German interface shows them with German names (Strg, Umschalt, Bild↑,
Leertaste …) automatically. Never write `[[Strg+C]]`, `[[Umschalt]]` or
`[[Leertaste]]`, and do not add asides like "(auf deutschen Tastaturen
Strg)". A combination goes into one pair of brackets: `[[AltGr+Q]]`, not
`[[AltGr]]+[[Q]]`. A `+` between two key names separates them; the plus
key itself is `[[+]]`, and with a modifier `[[Ctrl++]]` or `[[AltGr++]]`.
POSIX classes like `[[:digit:]]` and bash tests like `[[ -f x ]]` never
become keys, but belong in back-ticks anyway.

In a table cell, write a literal `|` as `\|` (also inside back-ticks:
`` `a \| b` ``); a plain `|` starts a new cell. Code that contains a
back-tick goes between double back-ticks: ``` ``echo `date``` ```.

Refer to menu items with their exact label (see `src/main/i18n.js`), in
italics: *Hilfe → Sonderzeichen* / *Help → Special characters*.

In code blocks that show a terminal session, put the prompt in front of the
command (`learner@rootcamp:~$ ls`) and the output below it, so it is clear
what is typed and what is printed. In inline code and in `solution.commands`
there is never a prompt: only what is typed.

### 1.3 Objectives and checks

A **check** is bash code that runs **as root** inside the learner's Linux after
every command the learner runs (and when an answer is entered). Exit status 0
means "objective met". These variables and helper functions exist
(`src/linux/checklib.bash`):

| Variable | Meaning |
|---|---|
| `LL_USER`, `LL_HOME` | learner's user name and home directory |
| `LL_LANG` | `de` or `en` |
| `LL_TASK` | the task's key, `module/lesson/task` |
| `LL_CWD` | current directory of the learner's shell |
| `LL_LAST_EXIT` | exit status of the learner's last command |
| `LL_LAST_CMD` | the learner's last command line (empty if there is no new one) |
| `LL_ANSWER` | text in the answer field |
| `LL_SHELL_USER` | the user of the shell in the terminal: `root` after `sudo -i` or `su -` (`LL_SHELL_UID`, `LL_SHELL_PID`: its user id and process id) |

| Helper | Passes when … |
|---|---|
| `answer` | (prints) the answer, trimmed, runs of spaces collapsed – for your own comparisons: `a=$(answer)` |
| `answer_is X…` / `answer_is_i X…` | the answer equals one of the values (`_i`: ignoring case, also Ä/ä) |
| `answer_contains_i TEXT…` | the answer contains one of the texts, ignoring case |
| `answer_is_number N` | the answer is the number N (`007` = `7`) |
| `answer_numbers_are N…` | the answer holds exactly these whole numbers, in any order (`3, 7 and 12`) |
| `answer_is_date YYYY-MM-DD` | the answer is this date as `2025-03-14`, `14.03.2025` or `14.3.2025` (a time after it is ignored) |
| `answer_is_path P` | the answer is the absolute path P (tolerates a trailing `/` and `~`; relative paths do not count) |
| `answer_leads_to P` | the answer is a path to P in any form: absolute, with `~`, or relative to `LL_CWD` |
| `answer_is_relpath FROM P` | the answer is a relative path that leads from directory FROM to P (`../books`) |
| `answer_matches REGEX` / `answer_matches_i REGEX` | the answer *contains* a match of the extended regex (`_i`: ignoring case); anchor it with `^…$` to compare the whole answer |
| `cwd_is P` | the shell is in directory P |
| `last_exit_is N`, `last_cmd_matches REGEX` | about the last command (use rarely, see 3.2) |
| `user_type NAME` | (prints) what NAME is in a new terminal of the learner, with the aliases and functions of `~/.bashrc`: `alias`, `function`, `builtin`, `file`, `keyword` or nothing |
| `shell_user_is U` | the shell in the terminal runs as U (`root` in a root shell) |
| `shell_var NAME` | (prints) the value of NAME in the learner's running shell; fails when it is not set |
| `shell_var_is NAME V`, `shell_var_set NAME`, `shell_var_unset NAME` | a variable of the running shell has exactly the value V / is set / is not set |
| `shell_var_exported NAME` | NAME is exported (`export`): programs started from the shell get it |
| `shell_alias NAME` (prints), `shell_alias_is NAME V` | an alias of the running shell (what it stands for) |
| `shell_function_exists NAME` | the running shell has a function NAME |
| `shell_path_has DIR` | the `PATH` of the running shell contains DIR (`~/bin`, `$HOME/bin`, `/home/u/bin/` all count) |
| `shell_eval CODE [ARG…]` | runs your own bash CODE where the variables and aliases of the running shell exist (as the user `nobody`; ARG as `$1` …) |
| `mode_is F 640`, `owner_is F u`, `group_is F g` | permissions / ownership |
| `file_contains F TEXT`, `file_has_line F LINE`, `file_matches F REGEX`, `line_count_is F N`, `same_content A B` | file contents |
| `file_is F TEXT` | the whole file is TEXT (line breaks at the end do not count) |
| `file_lines_are F TEXT` / `file_lines_any_order F TEXT` | the file has the lines of TEXT – in this order / in any order (each line as often as in TEXT); spaces at line ends and empty lines do not count |
| `dir_entries_are D NAME…` | directory D holds exactly these entries (hidden ones count, too), in any order |
| `tree_sum D` | (prints) a fingerprint of everything in D (names, types, link targets, contents) – remember it in the setup to check that D was not changed |
| `changed_since_task F` | F was created or changed after the task was set up (uses the status-change time, which `cp -p` or `touch -d` cannot fake) |
| `same_inode A B`, `is_symlink_to L TARGET`, `points_to L PATH` | links |
| `user_can_read/write/exec F` | the learner (not root!) may read/write/execute F |
| `user_exists U`, `group_exists G`, `in_group U G` | accounts |
| `pkg_installed P`, `service_active S`, `service_enabled S` | packages and services |
| `proc_running REGEX`, `proc_running_as U REGEX` | processes (matched against the full command line) |
| `user_crontab` | prints the learner's crontab |
| `as_user CMD…` | run CMD as the learner |
| `state_get KEY` | a value remembered by the setup |

`sticky: true` keeps an objective ticked once it was met (for things that are
only true for a moment, like "abort `sleep` with [[Ctrl+C]]"). Answer
objectives are always sticky.

The shell integration also works in a root shell (`sudo -i`), in a nested
`bash` and after `ssh localhost`: `LL_CWD` and friends then describe that
shell. `LL_LAST_CMD` is also set for a command line with a space in front
and for a repeated line, which bash leaves out of its history.

**Inside the running shell.** No other program can see the variables,
aliases or functions of a running bash. So before every prompt the shell
integration writes them (`declare -p`, `alias -p`, `declare -F`) to
`/run/rootcamp/shells/UID.PID`, readable for the shell's owner only, and
the `shell_*` helpers read that file – about the shell that ran the last
command (after `sudo -i`: root's shell). They fail when there is no such file
(no command yet). bash's own changing variables (`RANDOM`, `SECONDS`,
`LINENO`, `UID`, `PPID` …) cannot be checked this way. To check what a *new*
terminal would have (lines in `~/.bashrc`), use `user_type` or read the file.

Checks and setups run with the same language settings as the learner's
terminal (`LANG=en_US.UTF-8`): `sort`, `ls` and `wc -m` behave the same
for both.

### 1.4 Feedback for typical mistakes

`feedback` entries recognise a **near miss** and name it while the task is not
complete yet: the file is in the wrong directory, a case variant exists
(`Notes.txt`), a name with a space became two files, `>` created a file named
like a command, `sort f > f` left an empty file, a script has Windows line
endings or no execute bit, files in the home now belong to root, `chmod 777`
was used. `when` is bash (run as root, same helpers as checks); the first
matching entry is shown under the checklist.

Feedback says **what** is wrong, in the words of the task – never how to fix
it (that is the job of the hints) and never praise or blame. One or two
sentences. One exception: when the starting state of the task is broken (a
practice file deleted or changed beyond repair), feedback may add one short
sentence that points to *Aufgabe → Aufgabe neu vorbereiten* (*Task →
Re-prepare task*). A `when` must never be true right after the setup (the tests
enforce this), and every entry should have a `fail` test with `feedback: N`.

### 1.5 Setups

Setups are bash, run as root, with the same helpers plus:

| Helper | Does |
|---|---|
| `put_dir PATH [MODE] [OWNER]` | create a directory (and missing parents), owned by the learner by default |
| `put_file PATH [MODE] [OWNER] <<'EOF' … EOF` | write a file from stdin (an existing file is overwritten), owned by the learner by default |
| `ensure_dir PATH…` | make sure these are directories of the learner; existing ones keep their content |
| `ensure_file PATH [MODE] [OWNER]` | like `put_file`, but a file that already has exactly this content stays untouched (its times stay); `state_get KEY \| ensure_file F` restores a remembered file |
| `empty_dir PATH …` | make PATH an empty directory **in place**: a shell standing in it stays valid |
| `fresh_dir PATH …` | remove PATH, then create it empty (a shell standing in it is left in a deleted directory – prefer `empty_dir`) |
| `remove PATH…` | remove paths; inside the home they are **moved to a root-only trash**, never destroyed |
| `remove_editor_files F…` | remove the swap files, backups and emergency saves that vim and nano leave next to F |
| `rand_code [N]`, `rand_num A B`, `rand_pick x y z` | random values |
| `state_set KEY VALUE` | remember a value for the checks |

These helpers never follow a symbolic link inside the learner's home: if the
learner made `~/data` a link to `/etc`, `put_dir ~/data` moves the link
aside and creates a real directory instead of changing `/etc`. A file or
link that stands where a directory must be is moved aside, too. So write
`put_dir`, `put_file`, `ensure_*` and `remove` – not plain `mkdir`,
`cp`, `chown` or `rm` – for anything in the home.

The lesson setup runs when the learner starts the lesson or jumps into one of
its tasks; a task setup runs when the task is opened. When the learner goes
on from a completed task to the next one, only the next task's setup runs –
it must cope with whatever the learner left behind. "Practise again" runs
both again, with new random values. After the setups the app remembers the
moment the task started (`changed_since_task`), also for a task without a
setup.

**Shared functions.** Bash functions that several setups or checks of a
module need go into the module's top-level `functions:` key. They are
loaded before every setup, check, feedback `when` and test `answer_cmd` of
the module – define a practice tree once and call it from each lesson setup:

```yaml
id: navigation
functions: |
  campus_tree() {
    ensure_dir "$LL_HOME/campus" "$LL_HOME/campus/library"
    printf 'Monday: soup\n' | ensure_file "$LL_HOME/campus/menu.txt"
  }
lessons:
  - id: where
    setup: campus_tree
```

### 1.6 Tests

`tools/test-content.js` runs every task in a real Linux and verifies:

- **initial** – right after the setups, doing nothing, the task is *not*
  complete and no feedback entry matches;
- **pass[i]** – after each passing solution, the task *is* complete;
- **fail[i]** – after each wrong attempt, the task is *not* complete (and, with
  `feedback: N`, feedback entry N is the one shown);
It runs three modes (`--mode jump,seq,app`, all by default):

- **jump** – every case on its own, after the lesson and task setup (as when
  the learner opens a task from the overview);
- **seq** – the lesson's tasks one after another, each solved with its first
  pass solution; only the first task gets the lesson setup. Tasks may build
  on earlier tasks of the same lesson. Runs in the other language, so setups
  that use `$LL_LANG` are tried in both;
- **app** – like seq, but in every task the learner first makes all the
  mistakes of its fail tests, then tries the first pass solution. If that
  does not work in the mess, the learner uses *Aufgabe → Aufgabe neu
  vorbereiten* (lesson and task setup run again) – after that the task must
  be solvable, whatever the mistakes left behind. Each task's setup must cope
  with what the previous task left over (initial must still hold). A fail
  test that completes the task together with the mistakes before it is a
  warning (!): check whether the checks are too weak.

`--repeat N` runs everything N times with new random values – this finds
rare collisions (a random wrong answer that happens to be right) and date
problems.

A test case may have `run` (bash run as the learner, login environment, starting
in `~`), `cwd` (start elsewhere), `answer` (`{home}`/`{user}` allowed),
`answer_cmd` (bash run as root after the run, its output is the answer),
`exit` / `last_cmd` (pretend values for the last command), `feedback` (the
index of the entry that must be shown, or `none` in a fail test: no entry may
match), `before` (bash run as root *before* the setups, to test that they
cope with leftovers such as a stray file or a link with a practice name; jump
mode only) and `steps` (a list of such cases run one after another, checks
after each).

Each run is a script in its own bash; its variables, aliases and functions
at the end are what the `shell_*` helpers see (like the learner's shell at
the next prompt). Two keys change that shell: `user: root` runs it as root
(stands for a root shell after `sudo -i`; also any other user name), and
`interactive: true` runs `bash -i`, which reads `~/.bashrc` first and
expands aliases – needed when a task changes `~/.bashrc` or
`~/.bash_aliases` and loads it with `source`. Without it, `source ~/.bashrc`
does nothing in a test (Debian's `.bashrc` stops at once in a shell that is
not interactive).

```bash
node tools/validate-content.js 03                    # format and lint rules, no Linux needed
LL_TEST_VM=t3 node tools/test-content.js 03          # one module in the test VM "t3"
LL_TEST_VM=t3 node tools/test-content.js 03 --lesson head-tail
LL_TEST_VM=t3 node tools/test-content.js 03 --task head-tail/follow --verbose
LL_TEST_VM=t3 node tools/test-content.js 03 --mode jump --repeat 5
```

The tests run in **test VMs**: copies of the learner's virtual machine in
`_dev/testvm/<name>` that share its read-only layers and get a fresh disk for
each run. Use your own name (`t1` … `t9`) when several people or agents test
at the same time; runs on the same test VM wait for each other. The dev
setup in `_dev/data/vm` must exist (run `node tools/dev-setup.js` once).
In the test VMs the user `learner` may use `sudo` without a password;
learners have to type theirs.

To look around or try things by hand, keep a test VM running with
`tools/vm.js`:

```bash
node tools/vm.js t3 run 'ls -la ~'            # bash as the learner
node tools/vm.js t3 root 'journalctl -n 20'   # bash as root
node tools/vm.js t3 term 'man ls' '/sort' q   # type into a real terminal, print the screen
node tools/vm.js t3 reset                     # fresh disk
node tools/vm.js t3 stop
```

`term` types each argument followed by Enter (`^C`, `^D`, `<Esc>` for keys,
`<raw>text` without Enter) and prints the screen plus what the shell
integration reported (status, directory, command, user). The learner's
password for `sudo` in a terminal is in `_dev/data/dev-password.txt`.

### 1.7 The learner's Linux

Debian 13 ("trixie") from the official cloud image, in a QEMU virtual
machine: kernel `6.12.x+deb13-cloud-amd64`, 2 CPUs, 1 GB RAM, a 16 GB disk,
network interface `enp0s1` with `10.0.2.15` behind NAT (the internet
works; the Windows computer itself is blocked), host name `rootcamp`,
language `en_US.UTF-8`, the time zone of the Windows computer. Lessons
must not hard-code any of these values (3.2): show them as examples
("something like `enp0s1`") and compute them in checks.

The program brings the image and the extra packages
(`src/linux/packages.list`) along and installs them without the internet.
So after the setup apt has **no package lists**: `apt install`, `apt show`
and `apt search` for packages that are not installed work only after
`sudo apt update`. That works without the internet, too: a small local
repository (`/var/lib/rootcamp/repo`, source
`/etc/apt/sources.list.d/rootcamp.sources` with `Trusted: yes`) holds the
packages of `src/linux/repo.list` (`tree`, `htop`, `jq`, `ncdu`,
`shellcheck`, `openssh-server`, `nginx`) with what they need, unchanged from Debian. Offline, `apt update` warns about
the Debian servers and still reads the local source; online, the Debian
servers offer the same packages or newer ones. A lesson that installs
packages starts with `sudo apt update`, says why, and uses only packages of
`repo.list` (ask the lead for more); `dpkg -l`, `dpkg -L`, `dpkg -S` and
`apt list --installed` work at once.

---

## 2. Teaching rules

1. **From zero.** Assume nothing that an earlier module did not teach
   (CURRICULUM.md says what each module teaches). Every new term gets one plain
   sentence and a `glossary` entry. On first use, German texts give the German
   term in bold and the English one in brackets: "**Verzeichnis** (englisch
   *directory*)" – commands, manuals and error messages are English, so
   learners need both words. Where Germans usually say the English word
   (Shell, Pipe), the German text uses it too. English texts use the English
   term, in bold on first use. German texts say *du*.
   Short, plain sentences without idioms, in both languages.
2. **Short explanations (minimal manual).** Before the first task of a lesson
   the learner reads at most about **150 words (German) / 120 words
   (English)**; 60–120 is better. A task goal stays under about 60 words.
   Background, history and special cases go into `more` (collapsed). Lesson
   titles say what you can do afterwards ("Eine Datei kopieren"), not
   "Der Befehl cp". When in doubt, cut text instead of adding it.
3. **Few new things at once.** A lesson introduces 1–3 new commands (or one
   command plus 2–3 options), at most about four new elements in total
   (counting symbols and ideas like `~`, `*`, `|`, "relative path"). Every new
   element is used in at least three tasks of the lesson with different files,
   and again in later lessons. Teach each part alone before combining parts
   (pipes, `sudo` + `apt`, `find -exec` come after the parts were used alone).
4. **Example first.** The explanation shows one tiny worked example (command
   and its output). The first task is the same kind of problem with other
   names or values. Procedures are never discovered unguided.
5. **Goals, not keystrokes – and the support fades.** Inside a lesson, move
   from stage A to D within 3–6 tasks; a new kind of task starts again at A
   or B. Review lessons use C–E, the final project only D–E.
   - A: command, goal and the visible result ("Zeige mit `ls -l` …; du siehst …").
   - B: the command, but not its syntax ("Kopiere … mit `cp` nach …").
   - C: the goal plus a toolbox of possible commands, some not needed.
   - D: only the target state ("In `~/archive` soll eine Kopie … liegen").
   - E: a scenario ("Das Skript startet nicht. Finde die Ursache und behebe sie.").
   Never write keystroke-by-keystroke recipes.
6. **Every correct way counts.** Never check which command was used. If there
   are several sensible ways, the tests prove that at least two of them pass.
7. **Learners type, values vary.** Names, numbers and codes are random per
   attempt where it makes sense, so a solution has to be understood, not
   copied. Answer tasks must be impossible to answer without the terminal.
8. **Checks are visible subgoals.** 1–5 objectives per task, each one
   checkable state ("`notes.txt` liegt in `~/project`", "nur du darfst sie
   lesen"). Guard against "works but wrong" with an objective or feedback
   (`chmod 777`, files deleted outside the task area, root-owned files in the
   home, a service started but not enabled when "after a restart" was asked).
9. **Hints are a ladder.** 2–4 hints, each a step further:
   1. *Point:* what to look at – the open objective, the last error message,
      `pwd`, `ls -l`.
   2. *Tool:* which command or concept, and where to read about it
      (`man chmod`, search for `/numeric`; `chmod --help`).
   3. *Template:* the command with placeholders, or the same thing with other
      values ("`chmod <Ziffern> <Datei>`; 6 = rw-, 4 = r--").
   The solution is the 4th step. Never repeat a hint; for combined commands
   split the hints per part and say in which order the parts come.
10. **Solutions are worked examples.** `solution.commands` is one good way;
    `solution.note` explains each part in one line and mentions that other
    ways are accepted.
11. **Debriefs are short.** One to three sentences after success: why it
    works, one alternative (later modules: up to three, with when each is
    better), a pitfall or a real-world tip. No praise, no "Super!". Success is
    stated by the app.
12. **Errors are teachers ("provoke, read, fix").** Each module has tasks in
    which the learner meets a real error message, reads it and fixes the
    cause. Messages are quoted exactly as Linux prints them (English, in a
    login shell with the prefix `-bash:`) and explained in German. Teach the
    anatomy *program: object: reason* (`cp: cannot stat 'x': No such file or
    directory`) and `echo $?`.
13. **Learn to help yourself.** From module 04 on, regularly require `man`,
    `--help` or `help` to find an option that the explanation did not mention.
    Hint 2 points into the manual rather than giving the option.
14. **Problem first only for big ideas.** Let learners try before explaining
    only for a few deep concepts (why `./script` is needed, `r`/`x` on
    directories, stdout vs stderr, process vs service, dependencies).
    Everything procedural is example first.
15. **Safe habits, taught where they matter.** `pwd` before destructive
    commands; `ls`/`echo` with the same glob before `rm`; quotes for names
    with spaces; never `sudo` a command you do not understand; never
    `chmod 777`; do not work as root.
16. **Review.** Every module ends with a lesson that mixes its skills with
    earlier modules, with less guidance (stages C–E), and deliberately mixes
    easily confused pairs (`cp`/`mv`, `>`/`>>`, `rm`/`rmdir`, `chmod`/`chown`,
    `find`/`grep`, `apt`/`dpkg`, `kill`/`pkill`, `start`/`enable`, `su`/`sudo`).
17. **General Linux first.** The system is Debian 13 ("trixie") from the
    official cloud image, running in a QEMU virtual machine: real systemd as
    PID 1, a real boot with GRUB, Debian's kernel for virtual machines
    (`uname -r` looks like `6.12.122+deb13-cloud-amd64`), host name
    `rootcamp`. Teach what works on every Linux; where something is
    Debian-specific (apt, adduser, file locations), say so and name the
    equivalent elsewhere (`dnf` on Fedora/RHEL, `pacman` on Arch) in one
    line.
18. **Honest about the virtual machine, never simulated.** Where the virtual
    machine differs from a physical computer (one virtual disk `/dev/vda`, a
    NAT network through QEMU, no second machine, the system runs only while
    the app is open), say it in one sentence and still teach the real concept
    with real substitutes (image files and loop devices instead of extra
    disks, localhost instead of a second machine). What cannot be done here
    is explained, and sample output from a physical machine is labelled as
    such.
19. **English inside Linux.** File and directory names and file contents are
    English; commands use ASCII quotes and hyphens. Linux terms appear in
    English (with the German word on first use), because that is what man
    pages, error messages and the internet use.
20. **German keyboard.** The first time a lesson needs `|`, `~`, `\`, `{ }`,
    `[ ]` or `@`, remind the learner how to type it ([[AltGr]]) or point to
    *Hilfe → Sonderzeichen*.
21. **Same content in both languages.** The English text says the same as the
    German one, with the same structure; it is not a summary.

## 3. Technical rules

### 3.1 Setups
- Idempotent and robust: the learner may have done *anything* before (even
  `sudo rm` something). Bring the needed state back; do not assume a clean
  system.
- Make sure the goal is **not** already met (the tests enforce this).
- Stay inside the module's own area: the home directory folder, user names,
  groups, ports and unit names that CURRICULUM.md assigns to the module. Use
  `remove`/`fresh_dir` for anything inside the home directory.
- Never overwrite the learner's own configuration files as a whole
  (`~/.bashrc`, `~/.ssh/…`, crontabs): remove or replace only the lines the
  task itself is about, or move files aside with `remove`.
- Files in the home belong to the learner (`put_file`/`put_dir` do this).
- Never kill all of the learner's processes – the learner's shell is one of
  them. Kill only processes the lesson started, by a unique name.
- Fast: seconds, not minutes. `apt-get` only where the lesson is about
  packages. Use `DEBIAN_FRONTEND=noninteractive` and `-y` there, and run
  `apt-get update` first (no package lists before that, 1.7).
- Things that keep running (services, timers, cron jobs, background
  processes) use the module's unique names and ports and must be harmless if
  they run forever (no busy loops, no files that grow without limit).

### 3.2 Checks
- Read-only. A check never changes anything.
- Strict enough that typical mistakes fail (write `fail` tests for them),
  tolerant of irrelevant differences (trailing newline, extra spaces, order
  where order does not matter, `~/x` vs `/home/user/x`).
- Compute environment-dependent values (umask, host name, IP address, kernel
  version, sizes) at check time; never hard-code them.
- `last_cmd_matches` is only for things that leave no other trace (using a key
  like [[Ctrl+C]]). Do not use it to force a command.
- When the learner's permission matters, test as the learner (`user_can_read`,
  `as_user …`), not as root.

### 3.3 Tests
- At least **two `pass`** cases that use genuinely different methods, and at
  least **one `fail`** case with a plausible mistake (one per `feedback` entry).
- Interactive programs (`nano`, `vi`, `less`, `top`) cannot run in tests:
  produce the same result non-interactively (`printf … > file`).
- Tests that need sudo just use `sudo` (the test user needs no password).
- Two modules must never use the same port, unit or user name (see
  CURRICULUM.md): a service of one module may still be running while the
  learner works on another.
- Write a `before` case for a setup that must cope with leftovers (a file
  where a directory belongs, a link with a practice name).
