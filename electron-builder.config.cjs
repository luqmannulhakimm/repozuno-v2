const { version } = require('./package.json')
const signed = process.env.REPOZUNO_RELEASE === '1'
const mac = process.platform === 'darwin'

module.exports = {
  appId: 'my.luqssolution.repozuno',
  productName: 'Repozuno',
  directories: { output: 'release', buildResources: 'build' },
  files: ['out/**/*', 'build/logo.png', 'LICENSE', 'package.json'],
  extraMetadata: { repozunoSignedUpdates: signed },
  extraResources: [{ from: '.vendor/gcm', to: 'gcm', filter: [mac ? 'osx-*/**/*' : 'win-x64/**/*'] }],
  forceCodeSigning: signed,
  publish: signed ? [{ provider: 'github', owner: 'luqmannulhakimm', repo: 'repozuno-v2', releaseType: 'release' }] : [],
  win: {
    icon: 'build/icon.ico',
    artifactName: 'Repozuno-' + version + '-Windows-x64.exe',
    target: [{ target: 'nsis', arch: ['x64'] }],
  },
  nsis: { oneClick: true, perMachine: false, createDesktopShortcut: true, runAfterFinish: true },
  mac: {
    icon: 'build/icon.icns',
    category: 'public.app-category.developer-tools',
    minimumSystemVersion: '13.0',
    // The app selects a native GCM binary at runtime. Keep both bundled copies during the universal merge.
    x64ArchFiles: 'Contents/Resources/gcm/**/*',
    artifactName: 'Repozuno-' + version + '-macOS-universal.' + '$' + '{ext}',
    target: [
      { target: 'dmg', arch: ['universal'] },
      ...(signed ? [{ target: 'zip', arch: ['universal'] }] : []),
    ],
    ...(signed ? { notarize: true } : { identity: '-', notarize: false }),
  },
}
