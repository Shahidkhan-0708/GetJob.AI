import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  withTimeout,
  fetchWithTimeout,
  profileGateState,
  greetingText,
  summaryText,
  quotaDisplay,
  approveSendState,
  retryExhausted,
} from '../f/src/lib/async-state.js'

describe('bounded async UI state', () => {
  it('withTimeout rejects a promise that never settles', async () => {
    await assert.rejects(
      withTimeout(new Promise(() => {}), 20, 'Profile lookup timed out'),
      /Profile lookup timed out/
    )
  })

  it('withTimeout passes through a settled value', async () => {
    assert.equal(await withTimeout(Promise.resolve(42), 1000, 'x'), 42)
  })

  it('fetchWithTimeout aborts a hung request with a clear message', async () => {
    const hungFetch = (url, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    await assert.rejects(
      fetchWithTimeout(hungFetch, 'https://example.invalid/api', {}, 20),
      /Request timed out/
    )
  })

  it('profile gate: failed profile is a terminal error, never a grant', () => {
    assert.equal(
      profileGateState({ loading: false, profile: null, error: 'unreachable', module: 'outreach' }),
      'error'
    )
    assert.equal(
      profileGateState({ loading: true, profile: null, error: null, module: 'outreach' }),
      'loading'
    )
  })

  it('profile gate: module not enabled is denied, owner allowed', () => {
    const operator = { role: 'college_operator', enabled_modules: ['outreach'] }
    assert.equal(
      profileGateState({ loading: false, profile: operator, error: null, module: 'job_search' }),
      'denied'
    )
    assert.equal(
      profileGateState({ loading: false, profile: operator, error: null, module: 'outreach' }),
      'allowed'
    )
    assert.equal(
      profileGateState({
        loading: false,
        profile: { role: 'owner', enabled_modules: [] },
        error: null,
        module: 'job_search',
      }),
      'allowed'
    )
  })

  it('greeting never renders a dangling placeholder name', () => {
    assert.equal(greetingText(15, '—'), 'Good afternoon')
    assert.equal(greetingText(15, ''), 'Good afternoon')
    assert.equal(greetingText(15, null), 'Good afternoon')
    assert.equal(greetingText(9, ' Shahid '), 'Good morning, Shahid')
  })

  it('summary labels degraded counts unavailable instead of zeros', () => {
    const text = summaryText({
      degraded: true, loading: false, activeCampaigns: 0, institutions: 0, queued: 0,
    })
    assert.match(text, /unavailable/)
    assert.doesNotMatch(text, /0 campaigns/)
    assert.equal(
      summaryText({ degraded: false, loading: false, activeCampaigns: 2, institutions: 3, queued: 4 }),
      '2 campaigns active · 3 institutions in flight · 4 drafts awaiting review'
    )
  })

  it('quota display is a stable unavailable placeholder when degraded', () => {
    assert.deepEqual(
      quotaDisplay({ degraded: true, loading: false, sent: 0, cap: 50 }),
      { sentLabel: '—', capLabel: '—', pct: 0, unavailable: true }
    )
    assert.deepEqual(
      quotaDisplay({ degraded: false, loading: false, sent: 10, cap: 50 }),
      { sentLabel: '10', capLabel: '50', pct: 20, unavailable: false }
    )
  })

  it('approve & send disabled with reason when empty or degraded', () => {
    assert.equal(approveSendState({ count: 0, degraded: false, loading: false }).disabled, true)
    assert.match(
      approveSendState({ count: 5, degraded: true, loading: false }).reason,
      /unreachable/
    )
    assert.equal(approveSendState({ count: 5, degraded: false, loading: false }).disabled, false)
  })

  it('retry exhaustion is terminal at the cap', () => {
    assert.equal(retryExhausted(7), false)
    assert.equal(retryExhausted(8), true)
  })
})
