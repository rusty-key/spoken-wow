/** Whether the desktop session is KDE Plasma. A miss swaps KWallet out and strands the secrets sealed there. */
export function isKdeSession(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.KDE_FULL_SESSION || env.KDE_SESSION_VERSION) return true
  return [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP, env.DESKTOP_SESSION]
    .join(':')
    .split(/[:;]/)
    .some((value) => /^(?:kde|plasma)/i.test(value.trim().split('/').pop() ?? ''))
}

export function shouldUseAppImageLibsecret(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  args: readonly string[]
): boolean {
  return (
    platform === 'linux' &&
    Boolean(env.APPIMAGE) &&
    !isKdeSession(env) &&
    !args.some((arg) => arg.split('=')[0] === '--password-store')
  )
}
