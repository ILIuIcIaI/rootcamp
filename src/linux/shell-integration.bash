# Rootcamp - shell integration
# ----------------------------------
# This file is loaded by /etc/bash.bashrc for every interactive bash, also in
# a root shell (sudo -i) or after "ssh localhost", so that the Rootcamp
# window can follow you there.
#
# After every command it sends one invisible terminal escape sequence to the
# terminal. It contains the exit status of the command, the current directory,
# the command line, your user id and name and the process id of this shell.
# The Rootcamp window uses it to know when it should check your task and
# which shell to look at when a program seems to hang; other terminals simply
# ignore it. Right before that, it writes the variables, aliases and function
# names of this shell to a file in /run/rootcamp/shells that only you
# (and root) can read: no other program can look inside a running shell, and
# tasks about variables and aliases need to. Nothing else happens: no command
# behaves differently because of this file. You are welcome to read it; it is
# part of what you will learn.

if [[ $- == *i* && -t 1 && -z "${__ROOTCAMP_HOOKED:-}" ]]; then
  __ROOTCAMP_HOOKED=1
  __rootcamp_user=$(id -un 2>/dev/null)

  # The state file: one per shell (user id and process id), made readable for
  # its owner only. The dump runs directly from PROMPT_COMMAND (below), never
  # inside a function with local variables: declare -p would list those, too.
  __rootcamp_state=/run/rootcamp/shells/$EUID.$$
  ( umask 077; : > "$__rootcamp_state" ) 2>/dev/null || __rootcamp_state=
  __rootcamp_dump() {
    [[ -n "${__rootcamp_state-}" ]] || return
    [[ -f "$__rootcamp_state" ]] || ( umask 077; : > "$__rootcamp_state" ) 2>/dev/null
    { builtin declare -p; builtin alias -p; builtin declare -F; } > "$__rootcamp_state" 2>/dev/null
  }

  # Which command line ran? Usually the newest history entry. But bash does
  # not save every line: Debian sets HISTCONTROL=ignoreboth, so a line that
  # starts with a space and a repeat of the line before are not saved. So two
  # helpers also note the first command of each line: PS0 (expanded after you
  # press Enter, right before the line runs) notes that a line was read, and a
  # DEBUG trap (it runs before a command) notes that command and removes
  # itself again. The report below sets it again for the next line, unless
  # you have typed a "trap ... DEBUG" yourself.
  __rootcamp_trap='{ if [[ -n ${__rootcamp_read-} ]]; then __rootcamp_first=$BASH_COMMAND; __rootcamp_read=; trap - DEBUG; fi; } 2>/dev/null'
  PS0='${__rootcamp_ps0[__rootcamp_read=1]-}'"${PS0-}"

  __rootcamp_report() {
    local status=$__rootcamp_status first=${__rootcamp_first-} cmd num word expanded seen
    __rootcamp_first= __rootcamp_read=
    [[ $first == __rootcamp_* ]] && first=
    # the newest history entry looks like "  42  ls -l": drop spaces, number, 2 chars
    cmd=$(HISTTIMEFORMAT= builtin history 1 2>/dev/null)
    cmd="${cmd#"${cmd%%[![:space:]]*}"}"
    num="${cmd%%[![:digit:]]*}"
    cmd="${cmd#"$num"}"
    cmd="${cmd:2}"
    if [[ -n "${__rootcamp_hist+x}" && "$num" != "$__rootcamp_hist" && -n "$cmd" ]]; then
      :   # a new history entry: the line as you typed it
    elif [[ -n "$first" ]]; then
      # a line that was not saved: a repeat of the newest entry (then report
      # that entry), or a line that started with a space (its first command).
      # The trap sees that command with its aliases replaced (ll -> ls -l ->
      # ls --color=auto -l), so compare with the entry after the same steps.
      expanded=$cmd seen=' '
      while word=${expanded%%[[:space:]]*}
            [[ "$word" =~ ^[[:alnum:]_.:+-]+$ && -n "${BASH_ALIASES[$word]+x}" && "$seen" != *" $word "* ]]; do
        seen+="$word "
        expanded=${BASH_ALIASES[$word]}${expanded#"$word"}
      done
      if [[ -z "$cmd" || ( "$cmd" != "$first"* && "$expanded" != "$first"* ) ]]; then
        cmd=$first
      fi
    else
      cmd=''   # the first prompt, an empty line, Ctrl+C at the prompt
    fi
    __rootcamp_hist=$num
    builtin printf '\e]6973;prompt;%s;%s;%s;%s;%s;%s\a' "$status" \
      "$(builtin printf '%s' "$PWD" | /usr/bin/base64 -w0)" \
      "$(builtin printf '%s' "$cmd" | /usr/bin/base64 -w0)" \
      "$EUID" "$$" "$__rootcamp_user"
    # after a "trap ... DEBUG" of yours, leave the DEBUG trap to you until you
    # reset it ("trap - DEBUG")
    local reset='^[[:space:]]*trap[[:space:]]+(--?[[:space:]]+)?DEBUG[[:space:]]*$'
    if [[ "$cmd" =~ $reset ]]; then
      __rootcamp_own_trap=''
    elif [[ "$cmd" == *trap* && "$cmd" == *DEBUG* ]]; then
      __rootcamp_own_trap=1
    fi
    [[ -z "${__rootcamp_own_trap-}" ]] && trap -- "$__rootcamp_trap" DEBUG
    # "set -x" shows every command bash runs; this report stays out of it
    if [[ $__rootcamp_xtrace == *x* ]]; then
      { set -x; return "$status"; } 2>/dev/null
    fi
    return "$status"
  }

  # PROMPT_COMMAND runs right before bash shows the prompt (bash >= 5.1 allows
  # an array). The first part keeps the exit status of your command and
  # switches off "set -x" without a trace, then the state is written and the
  # report sent; keep anything that is already there.
  __rootcamp_hook='{ __rootcamp_status=$? __rootcamp_xtrace=$-; set +x; } 2>/dev/null; __rootcamp_dump; __rootcamp_report'
  if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
    PROMPT_COMMAND=("$__rootcamp_hook" "${PROMPT_COMMAND[@]}")
  elif [[ -n "${PROMPT_COMMAND:-}" ]]; then
    PROMPT_COMMAND=("$__rootcamp_hook" "$PROMPT_COMMAND")
  else
    PROMPT_COMMAND=("$__rootcamp_hook")
  fi
fi
