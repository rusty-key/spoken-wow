const { execFileSync } = require('node:child_process')
const { copyFileSync } = require('node:fs')
const path = require('node:path')

const crate = path.join(__dirname, '../rust/backend')
const targetDir = path.join(crate, 'target')
const addon = 'spoken-pack-scanner.node'

function buildScanner(platform, arch, destination) {
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[arch]
  const os = { darwin: 'apple-darwin', win32: 'pc-windows-msvc', linux: 'unknown-linux-gnu' }[platform]
  if (!cpu || !os) throw new Error(`Unsupported Rust target ${platform}/${arch}`)
  const target = `${cpu}-${os}`
  const library = {
    darwin: 'libspoken_manager_backend.dylib',
    win32: 'spoken_manager_backend.dll',
    linux: 'libspoken_manager_backend.so'
  }[platform]
  execFileSync('cargo', ['build', '--locked', '--release', '--target', target, '--target-dir', targetDir], {
    cwd: crate,
    stdio: 'inherit'
  })
  copyFileSync(path.join(targetDir, target, 'release', library), path.join(destination, addon))
}

module.exports = function afterPack({ electronPlatformName, arch, packager, appOutDir }) {
  const { Arch } = require('electron-builder')
  buildScanner(electronPlatformName, Arch[arch], packager.getResourcesDir(appOutDir))
}

if (require.main === module) buildScanner(process.platform, process.arch, targetDir)
