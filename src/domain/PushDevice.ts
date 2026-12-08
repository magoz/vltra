// How this browser names itself for Vltra's notifications and reads the server's push key. Pure,
// so both clients share it.

const devicePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Macintosh|Mac OS X/, 'Mac'],
  [/Windows/, 'Windows'],
  [/Linux/, 'Linux']
]

const browserPatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, 'Edge'],
  [/Firefox\/|FxiOS/, 'Firefox'],
  [/Chrome\/|CriOS/, 'Chrome'],
  [/Safari\//, 'Safari']
]

const firstMatch = (patterns: ReadonlyArray<readonly [RegExp, string]>, text: string) =>
  patterns.find(([pattern]) => pattern.test(text))?.[1]

/** How Settings names a device: `iPhone · app` (the Home Screen app), `Mac · Chrome`. */
export const deviceLabel = (userAgent: string, standalone: boolean): string =>
  `${firstMatch(devicePatterns, userAgent) ?? 'Device'} · ${
    standalone ? 'app' : (firstMatch(browserPatterns, userAgent) ?? 'browser')
  }`

/** A VAPID key (URL-safe base64) as the bytes `pushManager.subscribe` takes. */
export const keyBytes = (key: string): Uint8Array<ArrayBuffer> => {
  const base64 = `${key}${'='.repeat((4 - (key.length % 4)) % 4)}`
    .replaceAll('-', '+')
    .replaceAll('_', '/')

  return Uint8Array.from(atob(base64), character => character.charCodeAt(0))
}
