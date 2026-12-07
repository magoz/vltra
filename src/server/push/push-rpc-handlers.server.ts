import { PushRefused, PushRpcs } from '@/domain/PushRpcs'
import { savePushDevice } from '@/lib/data/vltra/push'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new PushRefused({ message })

/**
 * `PushRpcs` on the server: the Effect the Next app's `app/save-push-device-action.ts` runs, over
 * the runtime's push file.
 */
export const PushRpcHandlers = PushRpcs.toLayer({
  SavePushDevice: input => rpcCall('rpc.push.save-device', savePushDevice(input), refused)
})
