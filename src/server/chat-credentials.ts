import { Schema } from 'effect'
import type { HttpServerRequest } from 'effect/http'
import { isSameOrigin } from '@/server/http/same-origin'

// Host-only in production. Plain HTTP is for local development and isolated tests.
export const chatCookie = (web: URL) =>
  web.protocol === 'https:' ? '__Host-vltra-chat' : 'vltra-chat'

// The token is opaque. Only constrain the size and alphabet for cookie and Basic transport.
export const ChatToken = Schema.String.check(Schema.isPattern(/^[\x21-\x7e]{1,2048}$/))

const isToken = Schema.is(ChatToken)

/** Browser fetch omits Origin on same-origin reads. Require positive Fetch Metadata then;
 * writes and WebSockets must carry the configured origin. Never use Vltra's service password. */
export const chatAuthorization = (request: HttpServerRequest.HttpServerRequest, web: URL) => {
  const token = request.cookies[chatCookie(web)]

  if (!isToken(token)) return undefined

  const headers = request.headers
  const origin = headers['origin']

  if (origin === undefined) {
    if (
      (request.method !== 'GET' && request.method !== 'HEAD') ||
      headers['upgrade'] !== undefined ||
      headers['sec-fetch-site'] !== 'same-origin'
    )
      return undefined
  } else if (origin !== web.origin) return undefined

  if (!isSameOrigin({ get: name => (name === 'origin' ? web.origin : (headers[name] ?? null)) })) {
    return undefined
  }

  return `Basic ${btoa(`opencode:${token}`)}`
}
