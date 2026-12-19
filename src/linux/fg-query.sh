#!/bin/bash
# Rootcamp - what is the learner's terminal doing right now?
# Run as root with the process id of the learner's shell (the shell reports
# it after every command). Only reads /proc; changes nothing.
#
# Output, one line each:
#   SHELL               the shell itself is in the foreground: it waits for
#                       the rest of a command (the ">" prompt) or a here-document
#   GONE                that shell does not exist any more
#   P COMM STDIN WAIT   a process of the foreground job: its name, whether its
#                       input is the terminal (tty) or not (other), and 1 when
#                       it is blocked waiting for input
s=$1
[[ "$s" =~ ^[0-9]+$ && -d "/proc/$s" ]] || { echo GONE; exit 0; }

case "$(uname -m)" in
  aarch64|arm64) RD=63; WAITNR=" 63 72 73 " ;;        # read, pselect6, ppoll
  *)             RD=0;  WAITNR=" 0 7 23 270 271 " ;;  # read, poll, select, pselect6, ppoll
esac

# job PGID TTY DEPTH - describe the processes of one foreground process group
job() {
  local tp=$1 tty=$2 depth=$3 pid pg comm in w sc k kk ktty ktp
  ps -eo pid=,pgid=,comm= | while read -r pid pg comm; do
    [ "$pg" = "$tp" ] || continue
    in=$(readlink "/proc/$pid/fd/0" 2>/dev/null)
    [ "$in" = "$tty" ] && in=tty || in=other
    sc=$(cut -d' ' -f1,2 "/proc/$pid/syscall" 2>/dev/null)
    w=0
    case "$WAITNR" in *" ${sc%% *} "*) [ "$in" = tty ] && w=1 ;; esac
    [ "$sc" = "$RD 0x0" ] && w=1
    # sudo runs its command in a terminal of its own: look there instead
    if [ "$comm" = sudo ] && [ "$depth" -lt 3 ]; then
      for k in $(pgrep -P "$pid"); do
        for kk in $k $(pgrep -P "$k"); do
          ktty=$(readlink "/proc/$kk/fd/0" 2>/dev/null)
          case "$ktty" in
            /dev/pts/*)
              [ "$ktty" != "$tty" ] || continue
              ktp=$(ps -o tpgid= -p "$kk" | tr -d ' ')
              if [ -n "$ktp" ] && [ "$ktp" != -1 ]; then
                job "$ktp" "$ktty" $((depth + 1))
                continue 3
              fi
              ;;
          esac
        done
      done
    fi
    printf 'P %s %s %s\n' "$comm" "$in" "$w"
  done
}

tp=$(ps -o tpgid= -p "$s" | tr -d ' ')
tty=$(readlink "/proc/$s/fd/0" 2>/dev/null)
if [ "$tp" = "$s" ]; then echo SHELL; exit 0; fi
[ -n "$tp" ] && [ "$tp" != -1 ] && job "$tp" "$tty" 0
exit 0
