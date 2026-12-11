import { cleanVoiceAuthors, CONTRIBUTION_NAME_MAX_LENGTH, DEFAULT_SETTINGS, SETTING_CHOICES, type Settings } from './types'

export function sanitizeSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const out: Settings = { ...base }
  if (typeof raw !== 'object' || raw === null) return out
  const r = raw as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = r[key]
    if (v === undefined) continue
    if (key === 'voiceAuthors') {
      const authors = cleanVoiceAuthors(v)
      if (authors) out.voiceAuthors = authors
      continue
    }
    const want = typeof DEFAULT_SETTINGS[key]
    if (typeof v !== want) continue
    if (typeof v === 'string' && v.length > 2000) continue
    if (key === 'contributionName' && typeof v === 'string') {
      out.contributionName = v.trim().slice(0, CONTRIBUTION_NAME_MAX_LENGTH)
      continue
    }
    if (SETTING_CHOICES[key] && !SETTING_CHOICES[key].includes(v)) continue
    ;(out as unknown as Record<string, unknown>)[key] = v
  }
  return out
}
