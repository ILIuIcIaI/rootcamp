#!/bin/bash
# Rootcamp - runs (as root) every time the app starts. Idempotent.
# Makes sure the shell integration is still enabled and the state directories
# exist, sets the time zone of Windows (LL_TZ, e.g. Europe/Berlin) unless you
# have chosen another one yourself, gives you (LL_USER) sudo back if a
# practice task took it away, and removes practice files that task setups
# moved out of the way more than 14 days ago.
LL_LIB=/usr/local/lib/rootcamp

if ! grep -q 'rootcamp/shell-integration.bash' /etc/bash.bashrc 2>/dev/null; then
  printf '\n# Rootcamp: report finished commands to the Rootcamp window\n[ -r %s/shell-integration.bash ] && . %s/shell-integration.bash\n' \
    "$LL_LIB" "$LL_LIB" >> /etc/bash.bashrc
fi

mkdir -p /var/lib/rootcamp/state
chmod 700 /var/lib/rootcamp /var/lib/rootcamp/state

# the state of every interactive shell (see shell-integration.bash): /run is
# empty after every boot. Everybody may create a file here, nobody can list
# the folder, and each file is readable for its owner only.
mkdir -p /run/rootcamp/shells
chmod 755 /run/rootcamp
chmod 1733 /run/rootcamp/shells

# the time zone: follow Windows, but keep one that you have set yourself
# (for example with timedatectl set-timezone)
if [[ "${LL_TZ:-}" =~ ^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+){0,2}$ ]] && [ -f "/usr/share/zoneinfo/$LL_TZ" ]; then
  current=$(readlink /etc/localtime 2>/dev/null)
  current=${current##*/zoneinfo/}
  ours=$(cat /var/lib/rootcamp/timezone 2>/dev/null)
  if [ "$current" != "$LL_TZ" ] && { [ -z "$ours" ] || [ "$current" = "$ours" ]; }; then
    timedatectl set-timezone "$LL_TZ" 2>/dev/null || ln -sf "/usr/share/zoneinfo/$LL_TZ" /etc/localtime
    [ -f /etc/timezone ] && printf '%s\n' "$LL_TZ" > /etc/timezone
    current=$LL_TZ
  fi
  [ "$current" = "$LL_TZ" ] && printf '%s\n' "$LL_TZ" > /var/lib/rootcamp/timezone
fi

# sudo: "usermod -G" without -a takes away the group sudo, and a rules file
# in /etc/sudoers.d with a syntax error, or one that does not belong to root
# or that others may change, brings an error message with every sudo call.
# Both get in the way of later tasks. Without sudo you get the groups of the
# setup back; such a rules file goes to the trash folder (support, the file of
# module 13, starts again with its two comment lines). Like sudo, this skips
# names with a dot and names that end in ~.
if [[ "${LL_USER:-}" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] && id -u "$LL_USER" >/dev/null 2>&1 &&
   ! id -nG "$LL_USER" | tr ' ' '\n' | grep -qx sudo; then
  for g in adm cdrom sudo dip plugdev users; do
    if getent group "$g" >/dev/null && ! id -nG "$LL_USER" | tr ' ' '\n' | grep -qx "$g"; then usermod -aG "$g" "$LL_USER"; fi
  done
fi
for f in /etc/sudoers.d/*; do
  [ -f "$f" ] || continue
  case "${f##*/}" in *.*|*~) continue ;; esac
  if [ "$(stat -L -c %u -- "$f")" != 0 ] ||
     [ -n "$(find -H "$f" -maxdepth 0 \( -perm -o+w -o \( -perm -g+w ! -gid 0 \) \) -print)" ] ||
     ! visudo -cqf "$f" >/dev/null 2>&1; then
    mkdir -p /var/lib/rootcamp/trash && chmod 700 /var/lib/rootcamp/trash
    t="/var/lib/rootcamp/trash/$(date +%s%N)-${f##*/}"
    mv -- "$f" "$t" && touch -h -- "$t"
    if [ "${f##*/}" = support ]; then
      printf '%s\n' '# /etc/sudoers.d/support' '# sudo rules for the group support' > "$f" &&
        chown root:root "$f" && chmod 0440 "$f"
    fi
  fi
done

find /var/lib/rootcamp/trash -mindepth 1 -maxdepth 1 -mtime +14 -exec rm -rf {} + 2>/dev/null
exit 0
