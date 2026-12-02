import { describe, expect, it } from 'vitest'
import { isPhoneRequest } from '@/app/phone-request'

describe('isPhoneRequest', () => {
  it('trusts the mobile client hint, else a phone user agent', () => {
    expect(isPhoneRequest(new Headers({ 'sec-ch-ua-mobile': '?1' }))).toBe(true)
    expect(
      isPhoneRequest(
        new Headers({
          'user-agent':
            'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
        })
      )
    ).toBe(true)
    expect(
      isPhoneRequest(
        new Headers({
          'user-agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
        })
      )
    ).toBe(true)
  })

  it('takes desktops and requests without a user agent for desktops', () => {
    expect(
      isPhoneRequest(
        new Headers({
          'sec-ch-ua-mobile': '?0',
          'user-agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
        })
      )
    ).toBe(false)
    expect(isPhoneRequest(new Headers({}))).toBe(false)
  })
})
