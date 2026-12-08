import { describe, expect, it } from 'vitest'
import { shouldUseAppImageLibsecret } from '../src/main/desktop'

const APPIMAGE = '/tmp/Spoken.AppImage'

describe('Linux AppImage password-store selection', () => {
  it.each([
    { XDG_CURRENT_DESKTOP: 'KDE' },
    { XDG_SESSION_DESKTOP: 'plasma' },
    { DESKTOP_SESSION: 'plasmawayland' },
    { KDE_FULL_SESSION: 'true' },
    { KDE_SESSION_VERSION: '6' },
    { DESKTOP_SESSION: '/usr/share/xsessions/plasma' }
  ])('keeps KDE session %j on its own backend', (env) => {
    expect(shouldUseAppImageLibsecret('linux', { ...env, APPIMAGE }, [])).toBe(false)
  })

  it.each([
    ['an AppImage in Hyprland', 'linux', { APPIMAGE, XDG_CURRENT_DESKTOP: 'Hyprland' }, [], true],
    ['a non-AppImage launch', 'linux', {}, [], false],
    ['an explicit backend', 'linux', { APPIMAGE }, ['--password-store=kwallet5'], false],
    ['macOS', 'darwin', { APPIMAGE }, [], false]
  ] as const)('%s', (_, platform, env, args, expected) => {
    expect(shouldUseAppImageLibsecret(platform, env, args)).toBe(expected)
  })
})
