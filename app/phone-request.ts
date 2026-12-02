// The server's guess at the phone layout (`use-phone-layout.tsx`), from the request alone: it
// renders before the browser can measure its width. Not a client module, so the layout's server
// component can call it.

/**
 * Whether the request came from a phone: Chromium's client hint (`Sec-CH-UA-Mobile: ?1`), else
 * `Mobi` in the user agent (Android phones and iPhones say `Mobile`; tablets do not).
 */
export const isPhoneRequest = (headers: Pick<Headers, 'get'>): boolean =>
  headers.get('sec-ch-ua-mobile') === '?1' || /Mobi/i.test(headers.get('user-agent') ?? '')
