import { cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubPhone } from '@/app/testing/phone'
import { PhoneLayoutProvider, usePhoneLayout } from '@/app/use-phone-layout'

function Layout() {
  return <p>{usePhoneLayout() ? 'phone' : 'desktop'}</p>
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('usePhoneLayout', () => {
  it('is the desktop without matchMedia (jsdom) or on a wide window', () => {
    render(<Layout />)

    expect(screen.getByText('desktop')).toBeTruthy()

    cleanup()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    render(<Layout />)

    expect(screen.getByText('desktop')).toBeTruthy()
  })

  it('is the phone below lg', () => {
    stubPhone()
    render(<Layout />)

    expect(screen.getByText('phone')).toBeTruthy()
  })

  it("renders the server's guess on the server", () => {
    expect(
      renderToString(
        <PhoneLayoutProvider phone>
          <Layout />
        </PhoneLayoutProvider>
      )
    ).toBe('<p>phone</p>')
    expect(renderToString(<Layout />)).toBe('<p>desktop</p>')
  })
})
