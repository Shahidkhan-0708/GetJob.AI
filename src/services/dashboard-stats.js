// Canonical outreach metric definitions for the dashboard.
//
//   sentTotal  = rows ever accepted by the provider (sent status set)
//   sentToday  = sentTotal rows whose sent_at falls on the current
//                Asia/Kolkata calendar day (the daily send cap window;
//                the product sends daily 09:00 IST)
//   delivered  = confirmed delivered, where a reply counts as proof of
//                delivery even if no provider webhook ever fired
//   replied    = status Replied, a reply timestamp, or a classified
//                reply category
//
// Every surface (sidebar quota, send-window card, dials, pipeline) reads
// these numbers; nothing re-derives its own variant in the UI.

export const SENT_STATUSES = ['Sent', 'Delivered', 'Follow-up 1', 'Follow-up 2', 'Replied', 'Closed'];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Asia/Kolkata calendar-day key (YYYY-MM-DD) for a timestamp. */
export function istDayKey(value) {
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(t)) return null;
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function aggregateOutreachStats(rows, now = new Date()) {
  const list = Array.isArray(rows) ? rows : [];
  const todayKey = istDayKey(now);
  const byStatus = {};
  let sentTotal = 0;
  let sentToday = 0;
  let replied = 0;
  let ready = 0;
  let delivered = 0;
  let bounced = 0;
  let failed = 0;

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    byStatus[row.status] = (byStatus[row.status] || 0) + 1;
    const isSent = SENT_STATUSES.includes(row.status);
    const hasReply =
      row.status === 'Replied' ||
      Boolean(row.reply_received_at) ||
      Boolean(row.ai_category && row.ai_category !== 'OTHER');
    if (hasReply) replied += 1;
    if (['Ready', 'Claimed'].includes(row.status)) ready += 1;
    if (!isSent) continue;

    sentTotal += 1;
    if (row.sent_at && istDayKey(row.sent_at) === todayKey) sentToday += 1;

    // A reply is proof the message arrived, webhook or not. Bounce/failed
    // only count when there is no reply contradicting them.
    if (hasReply || row.delivery_status === 'Delivered' || row.status === 'Delivered') {
      delivered += 1;
    } else if (row.delivery_status === 'Bounced') {
      bounced += 1;
    } else if (row.delivery_status === 'Failed' || row.delivery_status === 'Blocked') {
      failed += 1;
    }
  }

  const rate = (n) => (sentTotal > 0 ? Math.min(100, Math.round((n / sentTotal) * 100)) : 0);
  const clamp = (n) => Math.min(n, sentTotal);
  return {
    total: list.length,
    // `sent` kept as the all-time total for older clients; new UI reads
    // sentTotal / sentToday explicitly.
    sent: sentTotal,
    sentTotal,
    sentToday,
    replied: clamp(replied),
    ready,
    byStatus,
    delivery: {
      sent: sentTotal,
      delivered: clamp(delivered),
      bounced: clamp(bounced),
      failed: clamp(failed),
      pending: Math.max(0, sentTotal - clamp(delivered) - clamp(bounced) - clamp(failed)),
      deliveryRate: rate(delivered),
      bounceRate: rate(bounced),
      replyRate: rate(replied),
    },
  };
}
