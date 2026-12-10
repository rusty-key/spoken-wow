import { CancelledError, PlainError, formatBytes, throwIfAborted } from './errors'
import { mainLocale, t } from './i18n'
import { loadPackScanner } from './pack-scanner'

export interface ZipLimits {
  bytes: number
  entries: number
}

export interface NativeZipExtraction {
  extract(file: string, dest: string, allowed: readonly string[], limits: ZipLimits): Promise<void>
  cancel(): void
  bytesDone(): number
}

function zipError(error: unknown, limits: ZipLimits): never {
  const message = error instanceof Error ? error.message : ''
  if (message === 'ZIP_CANCELLED') throw new CancelledError()
  if (message === 'ZIP_DAMAGED') throw new PlainError(t('install.damaged'))
  if (message === 'ZIP_ENTRIES') {
    throw new PlainError(t('install.tooManyEntries', { entries: limits.entries.toLocaleString(mainLocale()) }))
  }
  if (message === 'ZIP_SIZE') throw new PlainError(t('install.tooBig', { size: formatBytes(limits.bytes) }))
  if (message.startsWith('ZIP_OUTSIDE:')) {
    throw new PlainError(t('install.outside', { name: message.slice('ZIP_OUTSIDE:'.length) }))
  }
  throw error
}

export async function scanZip(file: string, limits: ZipLimits): Promise<{ entries: number; bytes: number }> {
  try {
    return await loadPackScanner().scanZip(file, limits)
  } catch (error) {
    zipError(error, limits)
  }
}

export async function extractZip(
  file: string,
  dest: string,
  allowed: readonly string[],
  limits: ZipLimits,
  signal: AbortSignal | undefined,
  onBytes: (done: number) => void
): Promise<void> {
  throwIfAborted(signal)
  const { ZipExtraction } = loadPackScanner()
  const job = new ZipExtraction()
  const cancel = () => job.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  let reported = 0
  const report = () => {
    const done = job.bytesDone()
    if (done === reported) return
    reported = done
    onBytes(done)
  }
  const timer = setInterval(report, 100)
  try {
    await job.extract(file, dest, allowed, limits)
    report()
    throwIfAborted(signal)
  } catch (error) {
    zipError(error, limits)
  } finally {
    clearInterval(timer)
    signal?.removeEventListener('abort', cancel)
  }
}
