/** Whether the current desktop session is KDE Plasma rather than a lightweight Wayland session. */
export function isKdeSession(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.KDE_FULL_SESSION === 'true' || env.KDE_FULL_SESSION === '1') return true
  return [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP, env.DESKTOP_SESSION]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split(/[:;]/))
    .some((value) => /^(?:kde|plasma)/i.test(value.trim()))
}

/** The password-store override is only for AppImage launches outside KDE Plasma. */
export function shouldUseAppImageLibsecret(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  args: readonly string[]
): boolean {
  return (
    platform === 'linux' &&
    Boolean(env.APPIMAGE) &&
    !isKdeSession(env) &&
    !args.some((arg) => arg === '--password-store' || arg.startsWith('--password-store='))
  )
}
