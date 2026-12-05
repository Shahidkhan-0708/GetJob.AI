import { useMemo, useState } from 'react'
import { Plus, Trash2, Skull, HeartPulse, Send, RefreshCw } from 'lucide-react'
import { RagShell } from '@/components/RagShell'
import { Card, Badge, MonoLabel } from '@/components/ui'

interface RingNode {
  id: string
  angle: number
  alive: boolean
  hints: Array<{ key: string; value: string; targetNodeId: string; vectorClock: Record<string, number> }>
  keys: Record<string, { value: string; vectorClock: Record<string, number> }>
}

function hashToAngle(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h) % 360
}

const INITIAL_NODES: RingNode[] = [
  { id: 'Node-A', angle: 35, alive: true, hints: [], keys: {} },
  { id: 'Node-B', angle: 155, alive: true, hints: [], keys: {} },
  { id: 'Node-C', angle: 275, alive: true, hints: [], keys: {} },
]

export function DynamoDemoPage() {
  const [nodes, setNodes] = useState<RingNode[]>(INITIAL_NODES)
  const [keyInput, setKeyInput] = useState('query:nodejs-backend-bangalore')
  const [valInput, setValInput] = useState('Top-5 cached jobs (TTL 600s)')
  const [lastLookup, setLastLookup] = useState<{
    key: string
    angle: number
    coordinator: string
    replicas: string[]
    sloppy: boolean
  } | null>(null)
  const [logs, setLogs] = useState<string[]>([
    'Ring initialized with 3 virtual-partition nodes: Node-A (35°), Node-B (155°), Node-C (275°).',
  ])

  const sortedNodes = useMemo(
    () => [...nodes].sort((a, b) => a.angle - b.angle),
    [nodes]
  )

  const addLog = (msg: string) => {
    setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 20))
  }

  const findPreferenceList = (keyAngle: number, list: RingNode[], n = 2) => {
    const sorted = [...list].sort((a, b) => a.angle - b.angle)
    if (sorted.length === 0) return { primary: null, healthyReplicas: [], sloppy: false }
    const startIdx = sorted.findIndex((node) => node.angle >= keyAngle)
    const rotated = startIdx === -1 ? sorted : [...sorted.slice(startIdx), ...sorted.slice(0, startIdx)]
    const primary = rotated[0]
    const healthyReplicas = rotated.filter((node) => node.alive).slice(0, n)
    const sloppy = !primary.alive && healthyReplicas.length > 0
    return { primary, healthyReplicas, sloppy }
  }

  const handlePutKey = (e: React.FormEvent) => {
    e.preventDefault()
    if (!keyInput.trim()) return
    const key = keyInput.trim()
    const angle = hashToAngle(key)
    const { primary, healthyReplicas, sloppy } = findPreferenceList(angle, sortedNodes, 2)

    if (!primary || healthyReplicas.length === 0) {
      addLog(`PUT "${key}" (${angle}°) FAILED: zero alive nodes in ring!`)
      return
    }

    const coordinator = healthyReplicas[0]
    setNodes((prev) => {
      // Compute next vector clock from existing values
      const existingClock: Record<string, number> = {}
      for (const n of prev) {
        const entry = n.keys[key]
        if (entry) {
          for (const [k, v] of Object.entries(entry.vectorClock)) {
            existingClock[k] = Math.max(existingClock[k] || 0, v)
          }
        }
      }
      const nextClock = { ...existingClock, [coordinator.id]: (existingClock[coordinator.id] || 0) + 1 }

      return prev.map((node) => {
        const isReplica = healthyReplicas.some((r) => r.id === node.id)
        if (!isReplica) return node
        const nextKeys = {
          ...node.keys,
          [key]: { value: valInput.trim() || 'cached', vectorClock: nextClock },
        }
        const nextHints =
          sloppy && node.id === coordinator.id
            ? [
                ...node.hints.filter((h) => !(h.key === key && h.targetNodeId === primary.id)),
                { key, value: valInput.trim() || 'cached', targetNodeId: primary.id, vectorClock: nextClock },
              ]
            : node.hints
        return { ...node, keys: nextKeys, hints: nextHints }
      })
    })

    setLastLookup({
      key,
      angle,
      coordinator: coordinator.id,
      replicas: healthyReplicas.map((r) => r.id),
      sloppy,
    })

    if (sloppy) {
      addLog(
        `SLOPPY QUORUM: Primary ${primary.id} is DOWN for "${key}" (${angle}°). Wrote to ${healthyReplicas.map((r) => r.id).join(', ')} with HINT stored on ${coordinator.id} for ${primary.id}.`
      )
    } else {
      addLog(
        `PUT "${key}" (${angle}°) -> Coordinator ${coordinator.id}, replicas [${healthyReplicas.map((r) => r.id).join(', ')}].`
      )
    }
  }

  const handleAddNode = () => {
    const idx = nodes.length + 1
    const letter = String.fromCharCode(64 + idx)
    const id = `Node-${letter}`
    const angle = hashToAngle(`${id}-${Date.now()}`)
    setNodes((prev) => [...prev, { id, angle, alive: true, hints: [], keys: {} }])
    addLog(`Added ${id} at ${angle}° — only keys in preceding arc rebalance to ${id}.`)
  }

  const handleRemoveLast = () => {
    if (nodes.length <= 1) return
    const removed = nodes[nodes.length - 1]
    setNodes((prev) => prev.slice(0, -1))
    addLog(`Removed ${removed.id} (${removed.angle}°) from ring.`)
  }

  const toggleNodeAlive = (nodeId: string) => {
    const target = nodes.find((n) => n.id === nodeId)
    if (!target) return
    const reviving = !target.alive

    if (!reviving) {
      setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, alive: false } : n)))
      addLog(`NODE KILLED: ${nodeId} (${target.angle}°) marked DOWN. Writes will use Sloppy Quorum + Hinted Handoff.`)
      return
    }

    // Revive and replay any Hinted Handoffs destined for nodeId
    let replayedCount = 0
    setNodes((prev) => {
      const hintsForTarget = prev.flatMap((n) => n.hints.filter((h) => h.targetNodeId === nodeId))
      replayedCount = hintsForTarget.length
      return prev.map((n) => {
        if (n.id === nodeId) {
          const mergedKeys = { ...n.keys }
          for (const h of hintsForTarget) {
            mergedKeys[h.key] = { value: h.value, vectorClock: h.vectorClock }
          }
          return { ...n, alive: true, keys: mergedKeys }
        }
        return {
          ...n,
          hints: n.hints.filter((h) => h.targetNodeId !== nodeId),
        }
      })
    })
    addLog(
      `NODE REVIVED: ${nodeId} is UP. Hinted Handoff synced ${replayedCount} queued key(s) back to ${nodeId}.`
    )
  }

  const handleReset = () => {
    setNodes(INITIAL_NODES)
    setLastLookup(null)
    setLogs(['Reset consistent hashing ring to 3 healthy nodes (Node-A, Node-B, Node-C).'])
  }

  return (
    <RagShell
      title="Dynamo Ring Demo — Consistent Hashing & Hinted Handoff"
      subtitle="Interactive 3-node Consistent Hashing Ring + Sloppy Quorum + Hinted Handoff + Vector Clocks (DeCandia et al. 2007). Production uses simplified SHA-256 cache + Hinted Handoff."
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6">
          {/* SVG Ring Visualization */}
          <Card className="p-5 flex flex-col items-center justify-between gap-4">
            <div className="w-full flex items-center justify-between">
              <MonoLabel className="text-[10px] uppercase">0°–360° Hash Ring</MonoLabel>
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-mono text-ink-dim hover:text-ink inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Reset
              </button>
            </div>

            <svg viewBox="0 0 260 260" className="w-60 h-60">
              <circle cx="130" cy="130" r="95" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" strokeDasharray="4 4" />
              {lastLookup && (() => {
                const rad = ((lastLookup.angle - 90) * Math.PI) / 180
                const kx = 130 + 95 * Math.cos(rad)
                const ky = 130 + 95 * Math.sin(rad)
                return (
                  <g>
                    <line x1="130" y1="130" x2={kx} y2={ky} stroke="#d97706" strokeWidth="1.5" strokeDasharray="3 3" />
                    <circle cx={kx} cy={ky} r="6" fill="#d97706" />
                    <text x={kx} y={ky - 10} textAnchor="middle" fontSize="9" fill="#92400e" fontFamily="monospace">
                      Key {lastLookup.angle}°
                    </text>
                  </g>
                )
              })()}
              {sortedNodes.map((node) => {
                const rad = ((node.angle - 90) * Math.PI) / 180
                const nx = 130 + 95 * Math.cos(rad)
                const ny = 130 + 95 * Math.sin(rad)
                const lx = 130 + 114 * Math.cos(rad)
                const ly = 130 + 114 * Math.sin(rad)
                return (
                  <g key={node.id}>
                    <circle
                      cx={nx}
                      cy={ny}
                      r="11"
                      fill={node.alive ? '#141d26' : '#dc2626'}
                      stroke="#fff"
                      strokeWidth="2"
                    />
                    <text x={nx} y={ny + 3} textAnchor="middle" fontSize="8" fill="#fff" fontFamily="monospace">
                      {node.id.replace('Node-', '')}
                    </text>
                    <text x={lx} y={ly + 3} textAnchor="middle" fontSize="9" fill="currentColor" fontFamily="monospace">
                      {node.angle}°
                    </text>
                  </g>
                )
              })}
            </svg>

            <div className="flex flex-wrap gap-2 w-full justify-center">
              <button
                type="button"
                onClick={handleAddNode}
                className="px-3 py-1.5 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Node
              </button>
              <button
                type="button"
                onClick={handleRemoveLast}
                disabled={nodes.length <= 1}
                className="px-3 py-1.5 rounded-full border border-ink/15 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove Node
              </button>
            </div>
          </Card>

          {/* Controls + Node Cards */}
          <div className="space-y-4">
            <Card className="p-5">
              <form onSubmit={handlePutKey} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
                <div>
                  <MonoLabel className="text-[10px] mb-1">Key (hashed to 0°–359°)</MonoLabel>
                  <input
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-[10px] border border-ink/15 bg-paper text-xs font-mono"
                  />
                </div>
                <div>
                  <MonoLabel className="text-[10px] mb-1">Value</MonoLabel>
                  <input
                    value={valInput}
                    onChange={(e) => setValInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-[10px] border border-ink/15 bg-paper text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" /> PUT Key
                </button>
              </form>

              {lastLookup && (
                <div className="mt-3 pt-3 border-t border-ink/10 flex flex-wrap gap-2 text-xs font-mono">
                  <Badge tone="neutral">Angle: {lastLookup.angle}°</Badge>
                  <Badge tone="blue">Coordinator: {lastLookup.coordinator}</Badge>
                  <Badge tone="neutral">Replicas: {lastLookup.replicas.join(', ')}</Badge>
                  {lastLookup.sloppy && <Badge tone="amber">Sloppy Quorum + Hint Stored</Badge>}
                </div>
              )}
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {sortedNodes.map((node) => (
                <Card key={node.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-mono font-semibold text-sm text-ink">{node.id}</p>
                      <p className="font-mono text-[11px] text-ink-dim">Token: {node.angle}°</p>
                    </div>
                    <Badge tone={node.alive ? 'sage' : 'terra'}>
                      {node.alive ? 'ALIVE' : 'DOWN'}
                    </Badge>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleNodeAlive(node.id)}
                    className={`w-full py-1.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                      node.alive
                        ? 'border border-red-500/40 text-red-700 hover:bg-red-500/10'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {node.alive ? <Skull className="w-3.5 h-3.5" /> : <HeartPulse className="w-3.5 h-3.5" />}
                    {node.alive ? 'Kill Node' : 'Revive (Sync Hints)'}
                  </button>

                  <div className="text-[11px] font-mono space-y-1">
                    <p className="text-ink-dim">Stored Keys ({Object.keys(node.keys).length}):</p>
                    {Object.entries(node.keys).map(([k, entry]) => (
                      <div key={k} className="p-1.5 rounded bg-ink/4 truncate">
                        <span className="font-semibold text-ink">{k}</span>
                        <div className="text-[10px] text-ink-dim">
                          vclock: {JSON.stringify(entry.vectorClock)}
                        </div>
                      </div>
                    ))}
                    {node.hints.length > 0 && (
                      <div className="p-1.5 rounded bg-amber/15 border border-amber/30 text-amber-ink">
                        Hints queued: {node.hints.map((h) => `${h.key}→${h.targetNodeId}`).join(', ')}
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </div>

        <Card className="p-4 space-y-2">
          <MonoLabel className="text-[10px] uppercase">Ring Event Log</MonoLabel>
          <div className="font-mono text-xs space-y-1 max-h-48 overflow-y-auto">
            {logs.map((line, i) => (
              <div key={i} className="text-ink-dim">{line}</div>
            ))}
          </div>
        </Card>
      </div>
    </RagShell>
  )
}

export default DynamoDemoPage
