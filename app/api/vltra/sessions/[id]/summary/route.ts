import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { summaryResponse } from '@/server/vltra-api/reads'

type Context = { readonly params: Promise<{ readonly id: string }> }

/** A finished run's answer excerpt and change totals (`summaryResponse`). */
export async function GET(request: Request, context: Context) {
  await connection()

  const { id } = await context.params

  return await runVltra(summaryResponse(request, id))
}
