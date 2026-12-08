import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { notificationsResponse } from '@/server/vltra-api/reads'

/** Settings' notifications: VAPID key and devices (`notificationsResponse`). */
export async function GET() {
  await connection()

  return await runVltra(notificationsResponse)
}
