# Rootcamp - helper functions for task setups and checks
# ------------------------------------------------------------
# Setup scripts and checks run as root inside the app's Linux, with the same
# language settings as the learner's terminal (LANG=en_US.UTF-8). This
# library is loaded before each of them, then the module's "functions" (if
# the module has any). Available variables:
#
#   LL_USER       the learner's user name
#   LL_HOME       the learner's home directory
#   LL_LANG       language of the app: de or en (for texts inside practice files)
#   LL_TASK       the task's key (module/lesson/task)
#   LL_CWD        (checks) current directory of the learner's shell
#   LL_LAST_EXIT  (checks) exit status of the learner's last command
#   LL_LAST_CMD   (checks) the learner's last command line
#   LL_ANSWER     (checks) what the learner typed into the answer field
#   LL_SHELL_USER (checks) the user of the shell in the terminal (root after
#                 "sudo -i"); LL_SHELL_UID and LL_SHELL_PID are its user id
#                 and process id (the shell_* helpers below use them)
#
# A check is a piece of bash code. It passes when its exit status is 0.
#
# Practice files belong to the learner, who may have changed, moved or
# replaced them, also with symbolic links (ln -s /etc ~/data). The put_*,
# ensure_*, empty_dir and remove helpers never follow a link inside the
# learner's home: a link that is in the way is moved aside, like any other
# file (see remove).

LL_STATE_DIR=/var/lib/rootcamp/state
LL_TRASH=/var/lib/rootcamp/trash

# ---------------------------------------------------------------- general --

# Run a command as the learner (with the learner's home as HOME).
as_user() { runuser -u "$LL_USER" -- env HOME="$LL_HOME" USER="$LL_USER" LOGNAME="$LL_USER" "$@"; }

# Remember a value between a setup and its checks (root-only storage).
state_set() { mkdir -p "$LL_STATE_DIR"; chmod 700 "$LL_STATE_DIR"; printf '%s' "$2" > "$LL_STATE_DIR/$1"; }
state_get() { cat "$LL_STATE_DIR/$1" 2>/dev/null; }

# Random values for setups (so that answers cannot simply be copied).
rand_code() { tr -dc 'A-HJ-NP-Z2-9' </dev/urandom | head -c "${1:-6}"; }      # e.g. K7Q2MX
rand_num()  { shuf -i "${1:-10}-${2:-99}" -n 1; }                              # rand_num 10 99
rand_pick() { shuf -n 1 -e "$@"; }                                             # rand_pick a b c

# ------------------------------------------------- internal: safe paths --

# The absolute path with . and .. resolved, without following links.
__ll_lex() { realpath -m -s -- "$1"; }

# __ll_parents PATH create|remove   (PATH from __ll_lex)
# Makes sure that no parent directory of PATH is a link made by the learner.
# Inside the home such a link is moved aside (the path then simply does not
# exist yet); with "create", a file that stands where a parent directory
# must be is moved aside, too. Outside the home only links owned by root
# (like /lib -> usr/lib) are followed.
__ll_parents() {
  local p= part rest=${1#/}
  while [[ "$rest" == */* ]]; do
    part=${rest%%/*}; rest=${rest#*/}
    p=$p/$part
    case "$p" in
      "$LL_HOME"/*)
        if [ -L "$p" ]; then __ll_trash "$p" || return 1; return 0; fi
        if [ "$2" = create ] && [ -e "$p" ] && [ ! -d "$p" ]; then __ll_trash "$p" || return 1; return 0; fi
        ;;
      *)
        if [ -L "$p" ] && [ "$(stat -c %u -- "$p")" != 0 ]; then
          echo "refusing to follow the symbolic link $p (it does not belong to root)" >&2; return 1
        fi
        ;;
    esac
  done
  return 0
}

# Move PATH (inside the home) to the root-only trash folder.
__ll_trash() {
  mkdir -p "$LL_TRASH" && chmod 700 "$LL_TRASH" || return 1
  if [ -z "${__LL_PRUNED:-}" ]; then   # once per script: forget what went there a month ago
    __LL_PRUNED=1
    find "$LL_TRASH" -mindepth 1 -maxdepth 1 -ctime +30 -exec rm -rf {} + 2>/dev/null
  fi
  mv -- "$1" "$LL_TRASH/$(date +%s%N)-${1##*/}" 2>/dev/null || rm -rf -- "$1"
}

# Paths that remove never touches: /, top-level directories, the home itself.
__ll_refused() { [ "$1" = / ] || [ "$1" = "$LL_HOME" ] || [[ "$1" != /*/* ]]; }

# File that marks when the current task was set up (see changed_since_task).
__ll_task_mark() { printf '%s/started/%s' "$LL_STATE_DIR" "$(printf '%s' "${LL_TASK:-none}" | tr -c 'A-Za-z0-9.-' '_')"; }
__ll_task_started() { mkdir -p "$LL_STATE_DIR/started" && chmod 700 "$LL_STATE_DIR" && touch "$(__ll_task_mark)"; }

# ------------------------------------------------------- setup: files/dirs --

# put_dir PATH [MODE] [OWNER[:GROUP]]
# Makes PATH a directory, with all missing parent directories, owned by OWNER
# (default: the learner). Existing directories keep their content and owner;
# only PATH itself gets MODE and OWNER. Inside the learner's home, a link or
# a file that is in the way is moved aside first.
put_dir() {
  local mode=${2:-755} owner=${3:-$LL_USER:$LL_USER} L d missing=()
  L=$(__ll_lex "$1") || return 1
  __ll_parents "$L" create || return 1
  if [ -L "$L" ] || { [ -e "$L" ] && [ ! -d "$L" ]; }; then
    case "$L" in
      "$LL_HOME"/*) __ll_trash "$L" || return 1 ;;
      *) echo "put_dir: $1 is in the way (not a directory)" >&2; return 1 ;;
    esac
  fi
  d=$L
  while [ ! -e "$d" ] && [ ! -L "$d" ]; do missing=("$d" "${missing[@]}"); d=$(dirname -- "$d"); done
  for d in "${missing[@]}"; do mkdir -- "$d" && chown -h -- "$owner" "$d" && chmod 755 -- "$d" || return 1; done
  chmod -- "$mode" "$L" && chown -h -- "$owner" "$L"
}

# put_file PATH [MODE] [OWNER[:GROUP]]   (content comes from stdin)
# Writes the file (an existing file is overwritten). Inside the learner's
# home, a link or a directory of that name is moved aside first.
put_file() {
  local mode=${2:-644} owner=${3:-$LL_USER:$LL_USER} L parent
  L=$(__ll_lex "$1") || return 1
  __ll_parents "$L" create || return 1
  if [ -L "$L" ] || [ -d "$L" ]; then
    case "$L" in
      "$LL_HOME"/*) __ll_trash "$L" || return 1 ;;
      *) [ -L "$L" ] && { echo "put_file: $1 is a symbolic link" >&2; return 1; } ;;
    esac
  fi
  parent=$(dirname -- "$L")
  [ -d "$parent" ] || put_dir "$parent" 755 "$owner" || return 1
  cat > "$L" && chmod -- "$mode" "$L" && chown -h -- "$owner" "$L"
}

# remove PATH...   Remove files, directories or links if they exist. Nothing
# inside the learner's home is deleted: it is moved to a root-only trash
# folder (/var/lib/rootcamp/trash, emptied after 30 days), so a setup
# can never destroy the learner's own work. Everything else is deleted.
# A link is removed itself, never what it points to.
remove() {
  local p L
  for p in "$@"; do
    [ -e "$p" ] || [ -L "$p" ] || continue
    L=$(__ll_lex "$p") || return 1
    __ll_parents "$L" remove || return 1
    [ -e "$L" ] || [ -L "$L" ] || continue
    if __ll_refused "$L"; then echo "remove: refusing to remove $p" >&2; return 1; fi
    case "$L" in
      "$LL_HOME"/*) __ll_trash "$L" || return 1 ;;
      *) rm -rf -- "$L" ;;
    esac
  done
}

# fresh_dir PATH [MODE] [OWNER]  - remove PATH (see remove) and create it empty.
# A shell that is inside PATH is left in a deleted directory; use empty_dir
# for a directory the learner may be standing in.
fresh_dir() { remove "$1" && put_dir "$@"; }

# empty_dir PATH [MODE] [OWNER]  - make PATH an empty directory in place: it
# stays the same directory, so a shell inside it stays valid. What was in it
# goes to the trash (see remove).
empty_dir() {
  put_dir "$@" || return 1
  local L f; L=$(__ll_lex "$1")
  for f in "$L"/* "$L"/.[!.]* "$L"/..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    remove "$f" || return 1
  done
}

# ensure_dir PATH...  - make sure these are directories owned by the learner
# (mode 755). Existing ones keep their content; a link or file in the way is
# moved aside. For practice trees that the learner may have changed.
ensure_dir() { local d; for d in "$@"; do put_dir "$d" || return 1; done; }

# ensure_file PATH [MODE] [OWNER[:GROUP]]   (content comes from stdin)
# Like put_file, but a file that already has exactly this content is left as
# it is (its times stay; only mode and owner are set). A file with other
# content goes to the trash first. Also restores a practice file from a value
# remembered with state_set:   state_get m08-list | ensure_file "$F"
ensure_file() {
  local mode=${2:-644} owner=${3:-$LL_USER:$LL_USER} t L rc
  t=$(mktemp) || return 1
  cat > "$t"
  L=$(__ll_lex "$1")
  if __ll_parents "$L" create && [ -f "$L" ] && [ ! -L "$L" ] && cmp -s -- "$t" "$L"; then
    chmod -- "$mode" "$L" && chown -h -- "$owner" "$L"
  else
    remove "$L" && put_file "$L" "$mode" "$owner" < "$t"
  fi
  rc=$?
  rm -f -- "$t"
  return $rc
}

# remove_editor_files FILE...  - remove what editors leave next to FILE: vim's
# swap files (.FILE.swp, .FILE.swo ...) and backups (FILE~), nano's
# emergency saves (FILE.save, FILE.save.1 ...).
remove_editor_files() {
  local f d b
  for f in "$@"; do
    d=$(dirname -- "$f"); b=$(basename -- "$f")
    remove "$d/.$b".sw[a-p] "$d/$b~" "$d/$b.save" "$d/$b.save".[0-9]* || return 1
  done
}

# ---------------------------------------------------------- checks: answers --

# The answer, trimmed, with runs of whitespace collapsed to one space.
answer() { printf '%s' "${LL_ANSWER:-}" | tr -s '[:space:]' ' ' | sed 's/^ //; s/ $//'; }

# answer_is EXPECTED...   exact match (after trimming) with one of the values
answer_is() { local a e; a=$(answer); for e in "$@"; do [ "$a" = "$e" ] && return 0; done; return 1; }

# answer_is_i EXPECTED... same, but ignoring upper/lower case (also Ä/ä)
answer_is_i() {
  local a e; a=$(answer); a=${a,,}
  for e in "$@"; do [ "$a" = "${e,,}" ] && return 0; done
  return 1
}

# answer_contains_i TEXT...   the answer contains one of the texts, ignoring case
answer_contains_i() {
  local a e; a=$(answer); a=${a,,}
  for e in "$@"; do [ -n "$e" ] && [[ "$a" == *"${e,,}"* ]] && return 0; done
  return 1
}

# answer_is_number N    numeric comparison ("007" equals "7")
answer_is_number() { local a; a=$(answer); [[ "$a" =~ ^[0-9]+$ ]] && [ "$((10#$a))" -eq "$((10#$1))" ]; }

# answer_numbers_are N...   the answer holds exactly these whole numbers, in
# any order and separated by anything ("3, 7 and 12")
answer_numbers_are() {
  local got want
  got=$(answer | grep -oE '[0-9]+' | sed -E 's/^0+([0-9])/\1/' | sort -n | tr '\n' ' ')
  want=$(printf '%s\n' "$@" | sed -E 's/^0+([0-9])/\1/' | sort -n | tr '\n' ' ')
  [ $# -gt 0 ] && [ "$got" = "$want" ]
}

# answer_is_date YYYY-MM-DD   the answer is this date, written as 2025-03-14
# or 14.03.2025 or 14.3.2025; a time after the date is ignored
answer_is_date() {
  local a y m d; a=$(answer); a=${a%%[ T]*}
  if [[ "$a" =~ ^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})$ ]]; then y=${BASH_REMATCH[1]} m=${BASH_REMATCH[2]} d=${BASH_REMATCH[3]}
  elif [[ "$a" =~ ^([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4})$ ]]; then d=${BASH_REMATCH[1]} m=${BASH_REMATCH[2]} y=${BASH_REMATCH[3]}
  else return 1; fi
  [ "$(printf '%04d-%02d-%02d' "$((10#$y))" "$((10#$m))" "$((10#$d))")" = "$1" ]
}

# answer_is_path PATH   an absolute path (or ~ for the home directory); a
# trailing slash does not matter. Relative answers do not count.
answer_is_path() {
  local a e; a=$(answer); a=${a/#\~/$LL_HOME}; e=$1
  [ "$a" != / ] && a=${a%/}; [ "$e" != / ] && e=${e%/}
  [ -n "$a" ] && [ "$a" = "$e" ]
}

# answer_leads_to PATH  a path to PATH in any form: absolute, with ~, or
# relative to the learner's current directory
answer_leads_to() {
  local a; a=$(answer); [ -n "$a" ] || return 1
  case "$a" in
    '~'|"~$LL_USER") a=$LL_HOME ;;
    '~/'*) a=$LL_HOME/${a#'~/'} ;;
    "~$LL_USER/"*) a=$LL_HOME/${a#"~$LL_USER/"} ;;
    /*) ;;
    *) [ -n "${LL_CWD:-}" ] || return 1; a=$LL_CWD/$a ;;
  esac
  [ "$(realpath -m -- "$a")" = "$(realpath -m -- "$1")" ]
}

# answer_is_relpath FROM TARGET   a relative path (not starting with / or ~)
# that leads from directory FROM to TARGET, e.g. ../books
answer_is_relpath() {
  local a; a=$(answer)
  [ -n "$a" ] && [[ "$a" != /* && "$a" != '~'* ]] || return 1
  [ "$(realpath -m -- "$1/$a")" = "$(realpath -m -- "$2")" ]
}

# answer_matches REGEX    the answer contains a match of the extended regular
# expression; anchor it (^...$) to compare the whole answer
answer_matches() { [[ "$(answer)" =~ $1 ]]; }

# answer_matches_i REGEX  the same, ignoring upper/lower case
answer_matches_i() {
  local a r; a=$(answer)
  shopt -s nocasematch; [[ "$a" =~ $1 ]]; r=$?; shopt -u nocasematch
  return $r
}

# ------------------------------------------------------ checks: the shell --

# cwd_is PATH   the learner's shell is currently in PATH
cwd_is() { [ -n "${LL_CWD:-}" ] && [ "$(realpath -m -- "$LL_CWD")" = "$(realpath -m -- "$1")" ]; }

last_exit_is()     { [ "${LL_LAST_EXIT:-}" = "$1" ]; }
last_cmd_matches() { [[ "${LL_LAST_CMD:-}" =~ $1 ]]; }

# user_type NAME   what NAME is in a new terminal of the learner (with the
# aliases and functions from ~/.bashrc): alias, function, builtin, file,
# keyword, or nothing
user_type() { as_user setsid -w env HISTFILE=/dev/null bash -ic 'type -t -- "$1"' _ "$1" </dev/null 2>/dev/null; }

# Inside the terminal's shell. Before every prompt that shell writes its
# variables, aliases and function names to /run/rootcamp/shells/
# LL_SHELL_UID.LL_SHELL_PID (see shell-integration.bash); the shell_* helpers
# read that file. Its content comes from the learner, so it is only loaded
# into an empty bash that runs as the user nobody. bash's own changing
# variables (RANDOM, SECONDS, LINENO, BASHPID, UID, EUID, PPID ...) show that
# helper bash, not the learner's shell. Without a state file (no prompt yet)
# every shell_* check fails.

# shell_user_is NAME   the shell in the terminal runs as NAME (after "sudo -i"
# or "su -": root)
shell_user_is() { [ -n "${LL_SHELL_USER:-}" ] && [ "$LL_SHELL_USER" = "$1" ]; }

__ll_varname() { [[ "$1" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; }
__ll_shell_file() {
  [[ "${LL_SHELL_UID:-}" =~ ^[0-9]+$ && "${LL_SHELL_PID:-}" =~ ^[0-9]+$ ]] || return 1
  local f="/run/rootcamp/shells/$LL_SHELL_UID.$LL_SHELL_PID"
  [ -f "$f" ] && [ ! -L "$f" ] && [ "$(stat -c %u -- "$f")" = "$LL_SHELL_UID" ] && printf '%s' "$f"
}

# shell_eval CODE [ARG ...]   runs bash CODE (ARG as $1, $2 ...) where the
# variables and aliases of the learner's shell exist. Status 2: no state.
shell_eval() {
  local f code=$1; f=$(__ll_shell_file) || return 2
  shift
  runuser -u nobody -- env -i PATH=/usr/bin:/bin bash --noprofile --norc \
    -c 'eval "$(cat)" 2>/dev/null; '"$code" _ "$@" < "$f"
}

# shell_var NAME              prints the value of NAME in the learner's shell
#                             (an array: its first element); fails when unset
# shell_var_is NAME VALUE     NAME is set to exactly VALUE
# shell_var_set NAME          NAME is set (maybe to an empty value)
# shell_var_unset NAME        NAME is not set (unset, or never set)
# shell_var_exported NAME     NAME is exported: programs started from the
#                             shell get it in their environment
shell_var() { __ll_varname "$1" || return 2; shell_eval '[[ -v $1 ]] && printf "%s" "${!1}"' "$1"; }
shell_var_is() { local v; v=$(shell_var "$1") || return 1; [ "$v" = "$2" ]; }
shell_var_set() { shell_var "$1" >/dev/null; }
shell_var_unset() { __ll_varname "$1" || return 2; shell_eval '! [[ -v $1 ]]' "$1"; }
shell_var_exported() {
  __ll_varname "$1" || return 2
  shell_eval 'd=$(declare -p -- "$1" 2>/dev/null) || exit 1; f=${d#declare -}; [[ ${f%% *} == *x* ]]' "$1"
}

# shell_alias NAME            prints what the alias NAME stands for; fails
#                             when the learner's shell has no such alias
# shell_alias_is NAME VALUE   the alias NAME stands for exactly VALUE
shell_alias() {
  [[ "$1" =~ ^[A-Za-z0-9_.:+-]+$ ]] || return 2
  shell_eval '[[ -v BASH_ALIASES[$1] ]] && printf "%s" "${BASH_ALIASES[$1]}"' "$1"
}
shell_alias_is() { local v; v=$(shell_alias "$1") || return 1; [ "$v" = "$2" ]; }

# shell_function_exists NAME  the learner's shell has a function NAME
shell_function_exists() {
  local f; f=$(__ll_shell_file) || return 2
  [[ "$1" =~ ^[A-Za-z0-9_.:+-]+$ ]] || return 2
  grep -qxF -e "declare -f $1" -e "declare -fx $1" -- "$f"
}

# shell_path_has DIR   the PATH of the learner's shell contains DIR (absolute,
# or ~/... in the home of the shell's user). An entry counts with a trailing
# / and with a leading ~ (bash itself expands that one when it searches)
shell_path_has() {
  local p h e want; p=$(shell_var PATH) || return 1
  h=$(shell_var HOME) || h=$LL_HOME
  want=$1; [[ "$want" == "~" || "$want" == "~/"* ]] && want=$h${want:1}
  want=$(realpath -m -s -- "$want")
  local -a parts; IFS=: read -r -a parts <<< "$p"
  for e in "${parts[@]}"; do
    [[ "$e" == "~" || "$e" == "~/"* ]] && e=$h${e:1}
    [[ "$e" == /* ]] || continue
    [ "$(realpath -m -s -- "$e")" = "$want" ] && return 0
  done
  return 1
}

# ------------------------------------------------------- checks: files --

mode_is()   { [ "$(stat -c %a -- "$1" 2>/dev/null)" = "$2" ]; }    # mode_is FILE 640
owner_is()  { [ "$(stat -c %U -- "$1" 2>/dev/null)" = "$2" ]; }
group_is()  { [ "$(stat -c %G -- "$1" 2>/dev/null)" = "$2" ]; }

file_contains() { [ -f "$1" ] && grep -qF -- "$2" "$1"; }        # literal text anywhere
file_has_line() { [ -f "$1" ] && grep -qxF -- "$2" "$1"; }       # one whole line, exactly
file_matches()  { [ -f "$1" ] && grep -qE -- "$2" "$1"; }        # extended regex, any line
line_count_is() { [ -f "$1" ] && [ "$(wc -l < "$1")" -eq "$2" ]; }
same_content()  { [ -f "$1" ] && [ -f "$2" ] && cmp -s -- "$1" "$2"; }

# file_is FILE TEXT   the whole file is TEXT (line breaks at the end do not count)
file_is() { [ -f "$1" ] && [ "$(cat -- "$1")" = "$(printf '%s' "$2")" ]; }

# file_lines_are FILE TEXT   the file has the lines of TEXT, in this order;
# spaces at the end of a line and empty lines do not count
file_lines_are() { [ -f "$1" ] && [ "$(__ll_lines < "$1")" = "$(printf '%s\n' "$2" | __ll_lines)" ]; }

# file_lines_any_order FILE TEXT   the same, but in any order (each line as
# often as in TEXT)
file_lines_any_order() {
  [ -f "$1" ] && [ "$(__ll_lines < "$1" | LC_ALL=C sort)" = "$(printf '%s\n' "$2" | __ll_lines | LC_ALL=C sort)" ]
}
__ll_lines() { sed 's/[[:space:]]*$//' | grep -v '^$'; }

# dir_entries_are DIR NAME...   DIR holds exactly these entries (files,
# directories, links; hidden ones count, too), in any order
dir_entries_are() {
  [ -d "$1" ] || return 1
  local d=$1; shift
  [ "$(find -H "$d" -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort)" = "$([ $# -gt 0 ] && printf '%s\n' "$@" | LC_ALL=C sort)" ]
}

# tree_sum DIR   prints a fingerprint of everything in DIR: names, types,
# link targets and file contents (not times, owners or modes). Remember it in
# the setup (state_set) and compare it in a check to see that DIR is unchanged.
tree_sum() {
  [ -d "$1" ] || { echo none; return 0; }
  ( cd -- "$1" && { find . -mindepth 1 -printf '%y %p %l\n'; find . -type f -exec sha256sum -- {} +; } ) |
    LC_ALL=C sort | sha256sum | cut -c1-64
}

# changed_since_task PATH   PATH was created or changed after the task was set
# up, so during this task. Uses the time of the last change of the file's
# status, which copies with cp -p or touch -d cannot fake.
changed_since_task() {
  local m; m=$(__ll_task_mark)
  [ -e "$1" ] || [ -L "$1" ] || return 1
  [ -f "$m" ] || return 0
  [ -n "$(find "$1" -maxdepth 0 -cnewer "$m" 2>/dev/null)" ]
}

# same_inode A B  (hard links: two names for the same file)
same_inode() {
  [ -e "$1" ] && [ -e "$2" ] && [ "$(stat -c '%d:%i' -- "$1")" = "$(stat -c '%d:%i' -- "$2")" ]
}
# is_symlink_to LINK TARGET   LINK is a symbolic link whose stored target is exactly TARGET
is_symlink_to() { [ -L "$1" ] && [ "$(readlink -- "$1")" = "$2" ]; }
# points_to LINK PATH         LINK is a symbolic link that resolves to PATH
points_to() { [ -L "$1" ] && [ -e "$1" ] && [ "$(readlink -f -- "$1")" = "$(readlink -f -- "$2")" ]; }

user_can_read()  { as_user test -r "$1"; }
user_can_write() { as_user test -w "$1"; }
user_can_exec()  { as_user test -x "$1"; }

# ------------------------------------------------------- checks: system --

user_exists()  { id -u -- "$1" >/dev/null 2>&1; }
group_exists() { getent group -- "$1" >/dev/null; }
in_group()     { id -nG -- "$1" 2>/dev/null | tr ' ' '\n' | grep -qxF -- "$2"; }
pkg_installed() { [ "$(dpkg-query -W -f='${db:Status-Status}' -- "$1" 2>/dev/null)" = installed ]; }
service_active()  { systemctl is-active --quiet -- "$1"; }
service_enabled() { systemctl is-enabled --quiet -- "$1"; }
proc_running()    { pgrep -f -- "$1" >/dev/null; }                  # by command line (regex)
proc_running_as() { pgrep -u "$1" -f -- "$2" >/dev/null; }
user_crontab()    { crontab -l -u "$LL_USER" 2>/dev/null; }
