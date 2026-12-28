import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GameInstall } from '../src/shared/types'
import { SettingsPage } from '../src/renderer/src/pages/SettingsPage'
import { initial, StoreContext, type Actions } from '../src/renderer/src/store'

function draw(source: GameInstall['source']): string {
  const game: GameInstall = {
    id: 'g1', root: '/wow/_forever_', addOnsPath: '/wow/_forever_/Interface/AddOns', flavorFolder: '_forever_', flavor: 'forever',
    product: 'wow_forever', label: 'WoW: Forever', source, writable: true
  }
  const state = { ...initial, ready: true, games: [game], gameId: game.id }
  return renderToStaticMarkup(createElement(StoreContext.Provider, { value: { state, actions: {} as Actions } }, createElement(SettingsPage)))
}

describe('Game Folders in Settings', () => {
  it.each(['auto', 'manual'] as const)('offers Remove on a game whose source is %s', (source) => {
    const html = draw(source)
    expect(html).toContain('/wow/_forever_')
    expect(html).toContain('>Remove</button>')
  })
})
