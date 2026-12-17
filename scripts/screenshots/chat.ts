import type { SessionInfo, SessionMessagesResponse } from '@opencode/client'
import { maps, minute } from './workspace.ts'

const model = { providerID: 'openai', id: 'gpt-5.4' }

const agent = 'build'

const { id, title, projectID, directory, activeAt: end } = maps

const location = { directory }

const session: SessionInfo = {
  id,
  title: title ?? id,
  projectID,
  location,
  model,
  agent,
  cost: 0,
  outcome: 'succeeded',
  tokens: { input: 18470, output: 2160, reasoning: 410, cache: { read: 32400, write: 0 } },
  time: { created: maps.created, updated: end, idle: end, viewed: end }
}

export const answer =
  'Saved maps now work in airplane mode, including the route line, trail names and elevation profile.'

const messages: SessionMessagesResponse = {
  cursor: {},
  data: [
    {
      type: 'user',
      id: 'msg_01',
      time: { created: end - 9 * minute },
      text: 'Can we let hikers save a trail map before heading out? It should work without a signal.'
    },
    {
      type: 'assistant',
      id: 'msg_02',
      agent,
      model,
      time: { created: end - 9 * minute, completed: end - 8 * minute },
      finish: 'stop',
      content: [
        {
          type: 'text',
          text: 'The trail page already caches the route. I can save the map tiles alongside it and show the download size before saving. Should older maps expire automatically?'
        }
      ]
    },
    {
      type: 'user',
      id: 'msg_03',
      time: { created: end - 6 * minute },
      text: 'Keep them until I remove them. Show how much space each map uses.'
    },
    {
      type: 'assistant',
      id: 'msg_04',
      agent,
      model,
      time: { created: end - 6 * minute, completed: end - minute },
      finish: 'tool-calls',
      content: [
        {
          type: 'tool',
          id: 'call_tests',
          name: 'shell',
          time: { created: end - 2 * minute, completed: end - minute },
          state: {
            status: 'completed',
            input: { command: 'pnpm test offline-maps', description: 'Run offline map tests' },
            content: [{ type: 'text', text: '18 tests passed' }]
          }
        }
      ]
    },
    {
      type: 'assistant',
      id: 'msg_05',
      agent,
      model,
      time: { created: end - minute, completed: end },
      finish: 'stop',
      content: [
        {
          type: 'text',
          text: `${answer}

- **Save offline** shows the estimated size before downloading.
- **Saved maps** lists the space each trail uses. Maps stay until you remove them.
- Interrupted downloads resume from the last saved tile.

I saved the 12 km Ridge Loop, closed the app and reopened it in airplane mode. The full route loaded from 8.4 MB of local tiles.

All 18 tests passed.`
        }
      ]
    },
    { type: 'idle', id: 'msg_06', outcome: 'succeeded', time: { created: end } }
  ]
}

const route = `/api/session/${id}`

export const chat = {
  '/api/info': { version: '2.6.1', pid: 1, urls: [], paths: { tmp: '/tmp' } },
  '/api/location': { directory, project: { id: projectID, directory, canonical: directory } },
  '/api/session': { data: [session], cursor: {} },
  '/api/session/active': [],
  [route]: session,
  [`${route}/message`]: { ...messages, data: messages.data.toReversed() },
  [`${route}/view`]: session,
  '/api/config': {},
  '/api/project': [],
  '/api/experimental/flag': {},
  '/api/experimental/automation': [],
  '/api/experimental/job': [],
  '/api/command': [],
  '/api/shell': [],
  '/api/form': [],
  '/api/rpc/opencode.goal/get': {},
  [`${route}/form`]: [],
  [`${route}/inbox`]: [],
  [`${route}/permission`]: [],
  '/api/agent': [{ id: agent, name: 'Build', mode: 'primary', hidden: false, model }],
  '/api/model': [{ ...model, name: 'GPT-5.4', modelID: model.id }],
  '/api/model/default': model,
  '/api/provider': [{ id: 'openai', name: 'OpenAI' }],
  '/api/vcs': { branch: 'offline-maps' }
}
