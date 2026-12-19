#!/bin/bash
# Rootcamp - one-time setup of the learning system
# ------------------------------------------------------
# Runs as root inside the Rootcamp virtual machine (Debian GNU/Linux 13,
# the official cloud image), right after its very first start.
# Usage:  provision.sh <username>      (the password is read from stdin)
#         LL_PACKAGES_DIR=<dir> provision.sh <username>
#                 installs the packages from the .deb files in <dir> (they
#                 came with Rootcamp) instead of downloading them
#         LL_REPO_DIR=<dir>
#                 .deb files (they came with Rootcamp) for a small local apt
#                 repository, see step 4
#
# What it does, so you can verify it yourself:
#   1. creates your user account, like the Debian installer would
#      (member of the groups adm, cdrom, sudo, dip, plugdev)
#   2. switches off automatic updates in the background (they would slow the
#      system down and lock the package manager while you practise)
#   3. installs what a typical Debian server has ("standard system utilities":
#      manual pages, bash completion, file, less, wget, curl, dig, rsync, ...)
#      plus zip and a few tools the lessons use; the list is in packages.list
#   4. keeps a few more Debian packages (repo.list) in a small apt repository,
#      /var/lib/rootcamp/repo with the source
#      /etc/apt/sources.list.d/rootcamp.sources, without installing them: the
#      lessons install them with apt, and that works without the internet, too
#   5. blocks access from this system to programs that run on your Windows
#      computer itself (QEMU would make them reachable as 10.0.2.2); the
#      internet stays reachable
#   6. sets the language like a Debian installation in "English (United States)":
#      English program messages, sorting and date formats of en_US.UTF-8
#   7. enables the Rootcamp shell integration (see shell-integration.bash)
#   8. switches off cloud-init: it set up this system at the first start and
#      is not needed any more
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

LL_USER="${1:?usage: provision.sh <username>}"
IFS= read -r LL_PASS || true
LL_LIB=/usr/local/lib/rootcamp
LL_VERSION=6

step() { printf '==> %s\n' "$*"; }

if ! [[ "$LL_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
  echo "invalid user name: $LL_USER" >&2; exit 2
fi
if [ -z "$LL_PASS" ]; then
  echo "no password given" >&2; exit 2
fi

step "waiting for the first start to finish"
cloud-init status --wait >/dev/null 2>&1 || true

step "user"
# the cloud image may create a default user "debian"; this system has only yours
if [ "$LL_USER" != debian ] && id -u debian >/dev/null 2>&1; then
  deluser --quiet --remove-home debian || true
fi
if ! id -u "$LL_USER" >/dev/null 2>&1; then
  adduser --quiet --disabled-password --comment '' "$LL_USER"
fi
usermod -aG adm,cdrom,sudo,dip,plugdev "$LL_USER"
printf '%s:%s\n' "$LL_USER" "$LL_PASS" | chpasswd
unset LL_PASS
rm -f /etc/sudoers.d/90-cloud-init-users

step "no automatic updates"
systemctl disable --now apt-daily.timer apt-daily-upgrade.timer >/dev/null 2>&1 || true
systemctl stop apt-daily.service apt-daily-upgrade.service unattended-upgrades.service >/dev/null 2>&1 || true
systemctl disable unattended-upgrades.service >/dev/null 2>&1 || true

step "packages"
mapfile -t LL_PKGS < <(sed -e 's/#.*//' -e 's/[[:space:]]//g' -e '/^$/d' "$LL_LIB/packages.list")
if [ "${#LL_PKGS[@]}" -eq 0 ]; then
  echo "no package list in $LL_LIB/packages.list" >&2; exit 2
fi
if [ -n "${LL_PACKAGES_DIR:-}" ] && compgen -G "$LL_PACKAGES_DIR/*.deb" >/dev/null; then
  # The packages came with Rootcamp: nothing is downloaded. Without
  # package lists apt knows only what is installed plus these files, which
  # were fetched for exactly this image. apt marks every file as wanted;
  # afterwards those only needed by others are marked as dependencies, as a
  # download would have done.
  manual_before=$(apt-mark showmanual | sed 's/:.*//')
  apt-get -o DPkg::Lock::Timeout=600 install -y -q --no-install-recommends "$LL_PACKAGES_DIR"/*.deb
  auto=()
  for deb in "$LL_PACKAGES_DIR"/*.deb; do
    p=$(dpkg-deb -f "$deb" Package)
    printf '%s\n' "${LL_PKGS[@]}" | grep -qxF -- "$p" && continue   # on the list
    grep -qxF -- "$p" <<<"$manual_before" && continue             # wanted before
    auto+=("$p")
  done
  if [ "${#auto[@]}" -gt 0 ]; then apt-mark auto "${auto[@]}" >/dev/null; fi
  apt-mark manual "${LL_PKGS[@]}" >/dev/null
  rm -rf "$LL_PACKAGES_DIR"
else
  apt-get -o DPkg::Lock::Timeout=600 update -q
  apt-get -o DPkg::Lock::Timeout=600 install -y -q --no-install-recommends "${LL_PKGS[@]}"
fi
missing=$(dpkg-query -W -f='${binary:Package} ${db:Status-Status}\n' "${LL_PKGS[@]}" 2>&1 | grep -v ' installed$' || true)
if [ -n "$missing" ]; then
  printf 'packages missing after the installation:\n%s\n' "$missing" >&2; exit 1
fi
apt-get clean

if [ -n "${LL_REPO_DIR:-}" ] && compgen -G "$LL_REPO_DIR/*.deb" >/dev/null; then
  step "local package repository"
  repo=/var/lib/rootcamp/repo
  rm -rf "$repo"
  mkdir -p "$repo"
  mv "$LL_REPO_DIR"/*.deb "$repo"/
  rm -rf "$LL_REPO_DIR"
  (
    cd "$repo"
    # the index apt reads: each package's control fields plus where the file
    # is and its checksum (what dpkg-scanpackages would write)
    for f in *.deb; do
      dpkg-deb -f "$f"
      printf 'Filename: ./%s\nSize: %s\nSHA256: %s\n\n' "$f" "$(stat -c %s "$f")" "$(sha256sum < "$f" | cut -d' ' -f1)"
    done > Packages
    {
      printf 'Origin: Rootcamp\nLabel: Rootcamp\nDate: %s\n' "$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S UTC')"
      printf 'Description: Debian packages that came with Rootcamp, for practice without the internet\n'
      printf 'SHA256:\n %s %s Packages\n' "$(sha256sum < Packages | cut -d' ' -f1)" "$(stat -c %s Packages)"
    } > Release
  )
  chmod 755 "$repo"
  chmod 644 "$repo"/*
  cat > /etc/apt/sources.list.d/rootcamp.sources <<'END_SOURCES'
# Debian packages that came with Rootcamp, so that "apt install" works without
# the internet, too. They are unchanged from the Debian servers and kept in
# /var/lib/rootcamp/repo. This source never leaves this computer and is not
# signed, so apt is told to trust it ("Trusted: yes").
Types: deb
URIs: file:/var/lib/rootcamp/repo
Suites: ./
Trusted: yes
END_SOURCES
fi

step "system settings"
sed -i 's/^# *\(en_US.UTF-8 UTF-8\)/\1/' /etc/locale.gen
grep -q '^en_US.UTF-8 UTF-8' /etc/locale.gen || echo 'en_US.UTF-8 UTF-8' >> /etc/locale.gen
locale-gen >/dev/null
update-locale LANG=en_US.UTF-8
hostnamectl set-hostname rootcamp 2>/dev/null || echo rootcamp > /etc/hostname

step "protect Windows"
cat > /etc/nftables.conf <<'EOF'
#!/usr/sbin/nft -f
# Written by Rootcamp.
# This virtual machine may use the internet, but not the programs that run
# on your Windows computer itself: QEMU makes them reachable under the
# address 10.0.2.2 (fec0::2 in IPv6). These rules block that address; only
# DHCP (UDP port 67), which gives this system its network address, stays open.
flush ruleset

table inet rootcamp {
  chain output {
    type filter hook output priority 0; policy accept;
    ip daddr 10.0.2.2 meta l4proto tcp reject with tcp reset
    ip daddr 10.0.2.2 udp dport != 67 reject
    ip6 daddr fec0::2 meta l4proto tcp reject with tcp reset
    ip6 daddr fec0::2 meta l4proto udp reject
  }
}
EOF
systemctl enable --now nftables.service >/dev/null 2>&1 || nft -f /etc/nftables.conf || true

step "integration"
if ! grep -q 'rootcamp/shell-integration.bash' /etc/bash.bashrc; then
  printf '\n# Rootcamp: report finished commands to the Rootcamp window\n[ -r %s/shell-integration.bash ] && . %s/shell-integration.bash\n' \
    "$LL_LIB" "$LL_LIB" >> /etc/bash.bashrc
fi
mkdir -p /var/lib/rootcamp/state
chmod 700 /var/lib/rootcamp /var/lib/rootcamp/state

step "cloud-init off"
touch /etc/cloud/cloud-init.disabled

step "tidy up"
fstrim -a >/dev/null 2>&1 || true
printf '%s\n' "$LL_VERSION" > /var/lib/rootcamp/provisioned
sync

step "done"
