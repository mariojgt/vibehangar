import { exists, join } from './disk.ts'

/** Where projects keep their own icon, best first. The ones for phones and home screens are large, and made to stand alone. */
const LIKELY = [
  /(^|\/)apple-(touch-)?icon(-180x180)?\.png$/i,
  /\.appiconset\/[^/]*(1024|512@2x)[^/]*\.png$/i,
  /\.appiconset\/[^/]+\.png$/i,
  /(^|\/)mipmap-xxxhdpi\/ic_launcher\.(png|webp)$/i,
  /(^|\/)ic_launcher-playstore\.png$/i,
  /(^|\/)app[-_]?icon\.(svg|png|webp)$/i,
  /(^|\/)icon\.(svg|png|webp)$/i,
  /(^|\/)(icon|logo|pwa|favicon|android-chrome)[-_]?(192|180|256|512|128|144|152|167)(x\d+)?\.(png|webp)$/i,
  /(^|\/)favicon\.svg$/i,
  /(^|\/)favicon([-_]?(96|64|48|32)(x\d+)?)?\.png$/i,
  /(^|\/)favicon\.ico$/i,
]
/** Deeper than a scan looks, or in a folder that it skips. */
const DEEP = ['android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp', 'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 'app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp', 'build/icon.png']
/** Somebody else's app, or an older one. */
const ASIDE = /(^|\/)(examples?|demos?|docs?|templates?|stubs?|samples?|fixtures?|backups?|old|artifacts|worktrees|scripts)\//i

/** The file in a project that is most likely its icon. */
export function findIcon(dir: string, paths: string[]): string | undefined {
  const all = [...paths, ...DEEP.filter((x) => exists(join(dir, x)))].flatMap((path) => {
    const rank = LIKELY.findIndex((x) => x.test(path))
    return rank < 0 ? [] : [{ path, rank: rank + (ASIDE.test(path) ? LIKELY.length : 0), depth: path.split('/').length }]
  })
  return all.sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.path.localeCompare(b.path))[0]?.path
}
