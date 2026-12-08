import { describe, expect, it } from 'vitest'
import { isKdeSession, shouldUseAppImageLibsecret } from '../src/main/desktop'

describe('Linux AppImage password-store selection', () => {
  it.each([
    { XDG_CURRENT_DESKTOP: 'KDE' },
    { XDG_SESSION_DESKTOP: 'plasma' },
    { DESKTOP_SESSION: 'plasmawayland' },
    { KDE_FULL_SESSION: 'true' },
    { KDE_SESSION_VERSION: '6' },
    { DESKTOP_SESSION: '/usr/share/xsessions/plasma' }
  ])('recognizes KDE session %j', (env) => {
    expect(isKdeSession(env)).toBe(true)
    expect(shouldUseAppImageLibsecret('linux', { ...env, APPIMAGE: '/tmp/Spoken.AppImage' }, [])).toBe(false)
  })

  it('selects libsecret for an AppImage in Hyprland', () => {
    expect(shouldUseAppImageLibsecret('linux', {
      APPIMAGE: '/tmp/Spoken.AppImage',
      XDG_CURRENT_DESKTOP: 'Hyprland',
      XDG_SESSION_DESKTOP: 'Hyprland'
    }, [])).toBe(true)
  })

  it('leaves non-AppImage launches and explicit backends alone', () => {
    expect(shouldUseAppImageLibsecret('linux', {}, [])).toBe(false)
    expect(shouldUseAppImageLibsecret('linux', { APPIMAGE: '/tmp/Spoken.AppImage' }, ['--password-store=kwallet5'])).toBe(false)
    expect(shouldUseAppImageLibsecret('darwin', { APPIMAGE: '/tmp/Spoken.AppImage' }, [])).toBe(false)
  })
})
