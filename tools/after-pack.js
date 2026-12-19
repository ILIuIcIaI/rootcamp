'use strict';
// electron-builder afterPack hook.
// - The program folder must not contain Electron's default app (it is only
//   there because the build copies the Electron that npm installed).
// - The .exe gets the program's icon and version information. electron-builder
//   would do that with rcedit, which it downloads from GitHub
//   (build.win.signAndEditExecutable); resedit does it here without a download.
const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');

const LANG = 1033;          // the language of Electron's own resources (en-US)
const CODEPAGE = 1200;      // UTF-16

function editExe(exeFile, { name, version, copyright, iconFile }) {
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exeFile), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  if (!groups.length) throw new Error(`${exeFile}: no icon to replace`);
  const icons = ResEdit.Data.IconFile.from(fs.readFileSync(iconFile)).icons.map((i) => i.data);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups[0].id, groups[0].lang, icons);

  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (!info) throw new Error(`${exeFile}: no version information`);
  const [major, minor, patch] = version.split('.').map((n) => parseInt(n, 10) || 0);
  info.setFileVersion(major, minor, patch, 0, LANG);
  info.setProductVersion(major, minor, patch, 0, LANG);
  const lang = { lang: LANG, codepage: CODEPAGE };
  for (const key of ['CompanyName', 'SquirrelAwareVersion']) info.removeStringValue(lang, key);
  info.setStringValues(lang, {
    FileDescription: name,
    ProductName: name,
    InternalName: name,
    OriginalFilename: path.basename(exeFile),
    FileVersion: version,
    ProductVersion: version,
    LegalCopyright: copyright,
  });
  info.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exeFile, Buffer.from(exe.generate()));
}

exports.default = async function afterPack(context) {
  const file = path.join(context.appOutDir, 'resources', 'default_app.asar');
  if (fs.existsSync(file)) fs.rmSync(file);

  if (context.electronPlatformName !== 'win32') return;
  const { appInfo } = context.packager;
  const root = context.packager.projectDir;
  const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').match(/^Copyright .*$/m);
  editExe(path.join(context.appOutDir, `${appInfo.productFilename}.exe`), {
    name: appInfo.productName,
    version: appInfo.version,
    copyright: `${license ? license[0] : ''} (MIT License)`.trim(),
    iconFile: path.join(root, 'build', 'icon.ico'),
  });
};

exports.editExe = editExe;
