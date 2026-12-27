import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeStats,
  normalizeHealth,
  normalizeIntegrations,
  serviceHealthState,
  normalizeRows,
  normalizeBulkProgress,
  normalizeJobStats,
  normalizeProfile,
} from '../f/src/lib/normalize.js'

describe('API payload normalization (dashboard crash regression)', () => {
  it('partial stats payloads never throw and always complete the shape', () => {
    for (const payload of [undefined, null, {}, { stats: {} }, { config: {} }, { outreach: {} }, 'junk', 42, []]) {
      const s = normalizeStats(payload)
      // The exact crash expression from the screenshot:
      assert.equal(typeof s.config.integrations.supabase, 'boolean')
      assert.equal(s.config.integrations.supabase, false)
      assert.equal(typeof s.outreach.sent, 'number')
      assert.equal(typeof s.config.dailySendLimit, 'number')
      assert.deepEqual(s.outreach.byStatus, {})
      assert.equal(typeof s.outreach.delivery.deliveryRate, 'number')
    }
  })

  it('stats with config but no integrations degrades to not-configured', () => {
    const s = normalizeStats({ contacts: 5, config: { dailySendLimit: 25 } })
    assert.equal(s.contacts, 5)
    assert.equal(s.config.dailySendLimit, 25)
    assert.deepEqual(s.config.integrations, {
      supabase: false, smtp: false, gmail: false, openai: false, airtable: false, apify: false,
    })
  })

  it('well-formed stats pass through unchanged in substance', () => {
    const s = normalizeStats({
      contacts: 10, campaigns: 2, reviewQueue: 3,
      outreach: { total: 8, sent: 6, replied: 1, ready: 2, byStatus: { Sent: 6 }, delivery: { deliveryRate: 90 } },
      config: { dailySendLimit: 50, integrations: { supabase: true, smtp: true } },
    })
    assert.equal(s.outreach.sent, 6)
    assert.equal(s.outreach.delivery.deliveryRate, 90)
    assert.equal(s.config.integrations.supabase, true)
    assert.equal(s.config.integrations.gmail, false)
  })

  it('wrong-typed fields fall back instead of poisoning renders', () => {
    const s = normalizeStats({ contacts: 'many', config: { dailySendLimit: 'fifty', integrations: 'yes' }, outreach: 'nope' })
    assert.equal(s.contacts, 0)
    assert.equal(s.config.dailySendLimit, 50)
    assert.equal(s.config.integrations.supabase, false)
    assert.equal(s.outreach.total, 0)
  })

  it('health missing/null/partial completes every service', () => {
    for (const payload of [undefined, null, {}, { supabase: null }, { supabase: { status: 'bogus' } }]) {
      const h = normalizeHealth(payload)
      assert.equal(h.supabase.status, 'not_configured')
      assert.equal(h.smtp.status, 'not_configured')
    }
    const h = normalizeHealth({ supabase: { status: 'connected', detail: 'ok' } })
    assert.equal(h.supabase.status, 'connected')
    assert.equal(h.openai.status, 'not_configured')
  })

  it('serviceHealthState with undefined int/health renders not-configured', () => {
    assert.equal(serviceHealthState('supabase', undefined, undefined).status, 'not_configured')
    assert.equal(serviceHealthState('supabase', null, null).status, 'not_configured')
    assert.equal(serviceHealthState('supabase', { supabase: true }, undefined).status, 'configured')
    assert.equal(
      serviceHealthState('supabase', undefined, { supabase: { status: 'error', detail: 'down' } }).status,
      'error'
    )
  })

  it('list payloads: non-arrays and junk rows become clean arrays', () => {
    assert.deepEqual(normalizeRows(undefined), [])
    assert.deepEqual(normalizeRows({ campaigns: [] }), [])
    assert.deepEqual(normalizeRows([null, 1, 'x', { id: 'a' }]), [{ id: 'a' }])
  })

  it('bulk progress and job stats tolerate partial payloads', () => {
    assert.deepEqual(normalizeBulkProgress(undefined), {})
    assert.deepEqual(normalizeBulkProgress({ a: 3, b: 'x' }), { a: 3 })
    const j = normalizeJobStats({})
    assert.equal(j.totalJobs, 0)
    assert.deepEqual(j.byStatus, {})
    assert.deepEqual(j.recentCompanyReplies, [])
    assert.equal(normalizeJobStats(null).totalApplications, 0)
  })

  it('profile normalization rejects malformed profiles, never grants', () => {
    assert.equal(normalizeProfile(undefined), null)
    assert.equal(normalizeProfile({}), null)
    assert.equal(normalizeProfile({ role: 'superuser', enabled_modules: ['outreach'] }), null)
    assert.equal(normalizeProfile({ role: 'owner' }), null)
    const p = normalizeProfile({ role: 'college_operator', enabled_modules: ['outreach', 'bogus'], active_workspace: 'nope' })
    assert.deepEqual(p.enabled_modules, ['outreach'])
    assert.equal(p.active_workspace, 'outreach')
  })

  it('integrations normalization is boolean-complete', () => {
    assert.deepEqual(normalizeIntegrations(undefined), {
      supabase: false, smtp: false, gmail: false, openai: false, airtable: false, apify: false,
    })
    assert.equal(normalizeIntegrations({ supabase: 1 }).supabase, false)
    assert.equal(normalizeIntegrations({ supabase: true }).supabase, true)
  })
})
