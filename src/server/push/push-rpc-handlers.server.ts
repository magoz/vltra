import { PushRefused, PushRpcs } from '@/domain/PushRpcs'
import { removePushDevice, savePushDevice, sendTestPush } from '@/lib/data/vltra/push'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new PushRefused({ message })

/**
 * `PushRpcs` on the server: the Effects the Next app's `app/save-push-device-action.ts`,
 * `remove-push-device-action.ts` and `test-push-action.ts` run, over the runtime's push file.
 */
export const PushRpcHandlers = PushRpcs.toLayer({
  SavePushDevice: input => rpcCall('rpc.push.save-device', savePushDevice(input), refused),
  RemovePushDevice: input => rpcCall('rpc.push.remove-device', removePushDevice(input), refused),
  TestPush: input => rpcCall('rpc.push.test', sendTestPush(input), refused)
})
