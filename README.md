<img src="build/icon.png" width="96" alt="">

# Rootcamp

**English** · [Deutsch](README.de.md)

<p align="center"><img src="docs/screenshot-en.png" width="800" alt="Rootcamp: the task on the left, the terminal on the right"></p>

**Learn Linux from zero – in a real Linux, without installing anything on
Windows.**

Rootcamp is a Windows program: short explanations and tasks on the
left, a real terminal with a real Debian GNU/Linux on the right. You type
real commands. After every command the program checks the *result* of your
work (files, permissions, processes, answers) – every correct way counts,
not only the one in the sample solution.

- **Real, not simulated:** Debian 13 from the official cloud image runs in a
  virtual machine (QEMU). What you learn works on any Linux.
- **Portable and safe:** the virtual machine lives entirely in the program
  folder. Nothing is installed, no administrator rights are needed, and Linux
  cannot access your Windows files. To remove it, delete the folder.
- **For beginners:** few new things per lesson, an example first, then you
  do it yourself; hints in steps when you are stuck; reviews at growing
  intervals.
- **English and German**, switchable in the menu. On the first start
  Rootcamp uses German if Windows is set to German, English otherwise.
- No points, no badges, no ads, no account.

## Course

The course leads in 27 modules from the first commands to services,
networking and scripts (plan: [docs/CURRICULUM.md](docs/CURRICULUM.md)).
Modules 1 to 15 are done: first steps, moving around the file system,
viewing files, finding help, managing files, editing text (nano and vim),
redirections and pipes, text tools, how the shell reads a command line, grep
and regular expressions, finding files, variables and the shell environment,
users, groups and sudo, permissions and ownership, links and inodes.

## Requirements

- Windows 10 or 11 (64-bit)
- 4 GB of RAM (Linux gets 1 GB of it)
- about 2 GB of free disk space
- no internet connection: Debian (the official cloud image, about 330 MB) and
  the extra packages come with the program
- recommended: the Windows feature *Windows Hypervisor Platform*. Linux is
  then ready after a few seconds. Without it everything works, only slower
  (software emulation). The program never changes Windows settings. You can
  turn it on yourself: Start → "Turn Windows features on or off" → tick
  *Windows Hypervisor Platform* → restart (this needs administrator rights).

## Download and start

1. Download `Rootcamp-<version>-win-x64-portable.zip` (about 520 MB) from
   [Releases](https://github.com/ILIuIcIaI/rootcamp/releases/latest).
2. Unpack the ZIP file (right-click → *Extract All …*), for example to
   `C:\Rootcamp`. Better not into a folder that OneDrive syncs: the virtual
   disk changes all the time and would be uploaded again and again.
3. Start `Rootcamp.exe` in the unpacked folder. The program is not signed,
   so the first time Windows may say "Windows protected your PC": *More info*
   → *Run anyway*.
4. On the first start you choose a user name and a password for your Linux.
   Then the program sets Linux up: in about half a minute with the Windows
   Hypervisor Platform, in a few minutes without it.

Your Linux and your progress are kept in the `data` folder next to the
program. If the program may not write there (for example under
`C:\Program Files`), it uses `%LOCALAPPDATA%\Rootcamp`. To remove
everything, delete the program folder (and that folder, if it exists).

## Development

```bash
npm install
npm run fetch-qemu        # portable QEMU from the MSYS2 repository into vendor/qemu
node tools/fetch-debian.js  # the Debian cloud image and the extra packages into vendor/debian
# or instead of the two: vendor/ exactly as in the last release
node tools/vendor-lock.js fetch
npm start                 # the app; developer data goes to _dev/data
npm run dist              # dist/Rootcamp-<version>-win-x64-portable.zip
```

`npm run dist` builds the program folder with electron-builder and packs it
with the `tar.exe` of Windows; it needs no downloads. `tools/after-pack.js`
gives the `.exe` its icon and version information with resedit (so
electron-builder does not need to download rcedit).
The zips of the releases are built on GitHub
(`.github/workflows/release.yml`): the program from this repository and the
third-party files exactly as listed in `tools/vendor-lock.json` – every file
with its SHA-256 and its source (an MSYS2 package or Debian's servers). After
new downloads with `fetch-qemu` and `fetch-debian`, `node tools/vendor-lock.js
make` writes the list again.
`node tools/make-icon.js` draws the icon (`build/icon.svg`, `.png`, `.ico`).

The course lives in `content/*.yaml` – one file per module, English and
German side by side. How to write lessons, checks and tests:
[docs/CONTENT-GUIDE.md](docs/CONTENT-GUIDE.md).

```bash
node tools/validate-content.js                  # format and style rules
node tools/dev-setup.js                         # once: set up the developer VM in _dev/data
LL_TEST_VM=t1 node tools/test-content.js 03     # test module 03 in a test copy of the VM
node tools/vm.js t1 term 'ls -l'                # try things in a test VM by hand
```

| Folder | What |
|---|---|
| `src/main` | Electron main process: the VM (`vm.js`), tasks and checks (`tutor.js`, `checker.js`), menus, help pages |
| `src/renderer` | the window: task panel, terminal (xterm.js), dialogs |
| `src/linux` | runs inside Linux: provisioning, the agent that runs checks and terminals, shell integration, check helpers |
| `content` | the course |
| `tools` | QEMU download, content validation and tests, test VMs |

## License

Rootcamp is released under the [MIT License](LICENSE).

Third-party software:

- **QEMU** (GPL-2.0 and other free licenses) – Windows binaries from the
  MSYS2 project, fetched by `tools/fetch-qemu.js`; the license texts and the
  list of the exact source packages are put next to them
  (`vendor/qemu/licenses`, `vendor/qemu/SOURCES.txt`).
- **Debian GNU/Linux** – the official cloud image (unchanged) and the extra
  packages from `src/linux/packages.list` and `src/linux/repo.list` come
  with the program
  (`resources\debian`), fetched from cloud.debian.org and deb.debian.org by
  `tools/fetch-debian.js`; not part of this repository. They are free
  software under the licenses of their packages (inside Linux:
  `/usr/share/doc/PACKAGE/copyright`); `SOURCES.txt` next to them lists the
  exact source packages with links to snapshot.debian.org.
- **Electron**, **xterm.js** (MIT), **yaml** (ISC).

Debian is a registered trademark of Software in the Public Interest, Inc.
Linux is a registered trademark of Linus Torvalds. This project is not
affiliated with either.

<p align="center"><img src="docs/emma.svg" alt="Rest in peace, Emma · 18.12.2026"></p>
