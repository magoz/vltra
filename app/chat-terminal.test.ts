import { describe, expect, it } from 'vitest'
import { hasDeadTerminal, Revive, reviveStep, sendOnline } from '@/app/chat-terminal'

/** A same-origin chat frame with OpenCode's terminal panel: one pane per given terminal. */
const chatFrame = (panes: ReadonlyArray<{ readonly dead: boolean; readonly hidden: boolean }>) => {
  const frame = document.createElement('iframe')

  document.body.append(frame)

  const frameDocument = frame.contentDocument

  if (frameDocument === null) throw new Error('no frame document')

  const panel = frameDocument.createElement('div')

  panel.id = 'terminal-panel'
  panes.forEach(({ dead, hidden }, index) => {
    const wrapper = frameDocument.createElement('div')

    wrapper.id = `terminal-wrapper-pty_${index}`

    if (hidden) wrapper.classList.add('hidden')

    wrapper.append(frameDocument.createElement('div'))

    if (dead) {
      const line = frameDocument.createElement('div')

      line.className = 'absolute inset-x-0 top-0 text-12-regular text-text-danger-base'
      line.textContent = 'Terminal disconnected'
      wrapper.append(line)
    }

    panel.append(wrapper)
  })
  frameDocument.body.append(panel)

  return frame
}

describe('dead terminal', () => {
  it('sees the shown pane once its socket dropped', () => {
    expect(hasDeadTerminal(chatFrame([{ dead: true, hidden: false }]))).toBe(true)
  })

  it('ignores live panes and the dead ones of tabs not shown', () => {
    expect(hasDeadTerminal(chatFrame([{ dead: false, hidden: false }]))).toBe(false)
    expect(
      hasDeadTerminal(
        chatFrame([
          { dead: true, hidden: true },
          { dead: false, hidden: false }
        ])
      )
    ).toBe(false)
    expect(hasDeadTerminal(chatFrame([]))).toBe(false)
  })
})

describe('revive', () => {
  it("sends `online` into the frame's own window", () => {
    const frame = chatFrame([])
    const received: Array<string> = []

    frame.contentWindow?.addEventListener('online', event => received.push(event.type))

    expect(sendOnline(frame)).toBe(true)
    expect(received).toEqual(['online'])
  })

  it('revives a dead pane at once, then after a doubling wait capped at 30 s', () => {
    const at = (state: Revive, now: number) => reviveStep(state, true, now)

    const first = at(Revive.Healthy(), 0)
    expect(first).toEqual({ state: Revive.Reviving({ attempts: 1, nextAt: 2000 }), revive: true })

    expect(at(first.state, 1999).revive).toBe(false)

    const second = at(first.state, 2000)
    expect(second).toEqual({ state: Revive.Reviving({ attempts: 2, nextAt: 6000 }), revive: true })

    const late = at(Revive.Reviving({ attempts: 9, nextAt: 100_000 }), 100_000)
    expect(late).toEqual({
      state: Revive.Reviving({ attempts: 10, nextAt: 130_000 }),
      revive: true
    })
  })

  it('starts over once the pane is live again', () => {
    const live = reviveStep(Revive.Reviving({ attempts: 4, nextAt: 50_000 }), false, 10_000)

    expect(live).toEqual({ state: Revive.Healthy(), revive: false })
    expect(reviveStep(live.state, true, 10_001).revive).toBe(true)
  })
})
