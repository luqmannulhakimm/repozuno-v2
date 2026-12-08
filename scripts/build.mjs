import { build } from 'esbuild'

await Promise.all(
  ['main', 'preload'].map((entry) => build({
    entryPoints: [`src/${entry}/index.ts`],
    outfile: `out/${entry}.cjs`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['electron', 'electron-updater'],
  })),
)
