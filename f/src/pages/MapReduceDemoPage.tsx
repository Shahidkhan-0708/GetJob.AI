import { useEffect, useState } from 'react'
import { Play, Skull, HeartPulse, RotateCcw, Cpu } from 'lucide-react'
import { RagShell } from '@/components/RagShell'
import { Card, Badge, MonoLabel } from '@/components/ui'

type ChunkStatus = 'pending' | 'mapping' | 'reassigned' | 'completed'

interface MapChunk {
  id: number
  range: string
  status: ChunkStatus
  workerId: string | null
  attempts: number
}

interface WorkerState {
  id: string
  alive: boolean
  activeChunkId: number | null
  processedCount: number
}

const INITIAL_CHUNKS: MapChunk[] = Array.from({ length: 10 }, (_, i) => ({
  id: i,
  range: `Listings ${i * 100 + 1}–${(i + 1) * 100}`,
  status: 'pending',
  workerId: null,
  attempts: 0,
}))

const INITIAL_WORKERS: WorkerState[] = [
  { id: 'Worker-1', alive: true, activeChunkId: null, processedCount: 0 },
  { id: 'Worker-2', alive: true, activeChunkId: null, processedCount: 0 },
  { id: 'Worker-3', alive: true, activeChunkId: null, processedCount: 0 },
]

export function MapReduceDemoPage() {
  const [chunks, setChunks] = useState<MapChunk[]>(INITIAL_CHUNKS)
  const [workers, setWorkers] = useState<WorkerState[]>(INITIAL_WORKERS)
  const [running, setRunning] = useState(false)
  const [reducedOutput, setReducedOutput] = useState<{
    totalInput: number
    deduplicated: number
    topSkills: string[]
  } | null>(null)
  const [logs, setLogs] = useState<string[]>([
    'Coordinator ready: 1,000 job listings split into 10 chunks of 100.',
  ])

  const appendLog = (msg: string) => {
    setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 25))
  }

  const runTick = () => {
    setChunks((prevChunks) => {
      const nextChunks = prevChunks.map((c) => ({ ...c }))
      setWorkers((prevWorkers) => {
        const nextWorkers = prevWorkers.map((w) => ({ ...w }))

        // 1. Complete any chunk currently mapping on an alive worker
        for (const w of nextWorkers) {
          if (w.alive && w.activeChunkId !== null) {
            const ch = nextChunks[w.activeChunkId]
            if (ch && ch.status === 'mapping') {
              ch.status = 'completed'
              w.processedCount += 1
              appendLog(`${w.id} COMPLETED Chunk #${ch.id} (${ch.range}).`)
              w.activeChunkId = null
            }
          }
        }

        // 2. Assign pending/reassigned chunks to idle alive workers
        for (const w of nextWorkers) {
          if (!w.alive || w.activeChunkId !== null) continue
          const target = nextChunks.find((c) => c.status === 'pending' || c.status === 'reassigned')
          if (target) {
            target.status = 'mapping'
            target.workerId = w.id
            target.attempts += 1
            w.activeChunkId = target.id
            appendLog(`Coordinator assigned Chunk #${target.id} to ${w.id} (attempt ${target.attempts}).`)
          }
        }

        return nextWorkers
      })

      const allDone = nextChunks.every((c) => c.status === 'completed')
      if (allDone) {
        setRunning(false)
        setReducedOutput({
          totalInput: 1000,
          deduplicated: 842,
          topSkills: ['Node.js', 'Python', 'PostgreSQL', 'RAG', 'TypeScript'],
        })
        appendLog('REDUCE PHASE COMPLETE: Deduplicated 1,000 -> 842 ranked job listings.')
      }

      return nextChunks
    })
  }

  useEffect(() => {
    if (!running) return undefined
    const timer = window.setInterval(runTick, 900)
    return () => window.clearInterval(timer)
  }, [running])

  const toggleWorker = (workerId: string) => {
    setWorkers((prevWorkers) => {
      const next = prevWorkers.map((w) => ({ ...w }))
      const target = next.find((w) => w.id === workerId)
      if (!target) return prevWorkers

      if (target.alive) {
        target.alive = false
        const droppedChunk = target.activeChunkId
        target.activeChunkId = null
        if (droppedChunk !== null) {
          setChunks((prevChunks) =>
            prevChunks.map((c) =>
              c.id === droppedChunk
                ? { ...c, status: 'reassigned', workerId: null }
                : c
            )
          )
          appendLog(
            `WORKER CRASHED: ${workerId} died on Chunk #${droppedChunk}! Coordinator marked Chunk #${droppedChunk} for REASSIGNMENT.`
          )
        } else {
          appendLog(`WORKER CRASHED: ${workerId} marked offline.`)
        }
      } else {
        target.alive = true
        appendLog(`WORKER REVIVED: ${workerId} rejoined Coordinator pool.`)
      }
      return next
    })
  }

  const handleReset = () => {
    setRunning(false)
    setChunks(INITIAL_CHUNKS)
    setWorkers(INITIAL_WORKERS)
    setReducedOutput(null)
    setLogs(['Coordinator reset: 1,000 listings split into 10 chunks of 100.'])
  }

  const completedCount = chunks.filter((c) => c.status === 'completed').length

  return (
    <RagShell
      title="MapReduce Coordinator Demo — 3-Worker Fault Tolerance"
      subtitle="Interactive Coordinator + 3 Workers processing 10 chunks of 100 listings (Dean & Ghemawat 2004). Kill any worker mid-map to observe live task reassignment."
    >
      <div className="space-y-6">
        {/* Controls */}
        <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Cpu className="w-5 h-5 text-ink-dim" />
            <div>
              <p className="font-semibold text-sm text-ink">
                Master Progress: {completedCount} / {chunks.length} Chunks Completed
              </p>
              <p className="text-xs text-ink-dim">
                Kill a worker while it is MAPPING to trigger automatic reassignment to a healthy worker.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              disabled={completedCount === chunks.length}
              className="px-4 py-2 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? 'Pause Auto-Run' : 'Auto-Run MapReduce'}
            </button>
            <button
              type="button"
              onClick={runTick}
              disabled={running || completedCount === chunks.length}
              className="px-3.5 py-2 rounded-full border border-ink/15 text-xs font-semibold disabled:opacity-40"
            >
              Step 1 Tick
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="px-3.5 py-2 rounded-full border border-ink/15 text-xs font-semibold inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </Card>

        {/* 3 Workers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {workers.map((w) => (
            <Card key={w.id} className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-sm text-ink">{w.id}</span>
                <Badge tone={!w.alive ? 'terra' : w.activeChunkId !== null ? 'amber' : 'sage'}>
                  {!w.alive ? 'CRASHED' : w.activeChunkId !== null ? `MAPPING #${w.activeChunkId}` : 'IDLE'}
                </Badge>
              </div>
              <p className="text-xs font-mono text-ink-dim">
                Chunks completed: <strong>{w.processedCount}</strong>
              </p>
              <button
                type="button"
                onClick={() => toggleWorker(w.id)}
                className={`w-full py-1.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                  w.alive
                    ? 'border border-red-500/40 text-red-700 hover:bg-red-500/10'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                {w.alive ? <Skull className="w-3.5 h-3.5" /> : <HeartPulse className="w-3.5 h-3.5" />}
                {w.alive ? 'Kill Worker' : 'Restart Worker'}
              </button>
            </Card>
          ))}
        </div>

        {/* 10 Chunks Grid */}
        <Card className="p-5 space-y-3">
          <MonoLabel className="text-[10px] uppercase">Coordinator Chunk Table (split = 100)</MonoLabel>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {chunks.map((c) => (
              <div
                key={c.id}
                className={`p-3 rounded-[12px] border text-xs font-mono space-y-1 ${
                  c.status === 'completed'
                    ? 'border-emerald-500/30 bg-emerald-500/10'
                    : c.status === 'mapping'
                      ? 'border-amber/40 bg-amber/10'
                      : c.status === 'reassigned'
                        ? 'border-red-500/40 bg-red-500/10'
                        : 'border-ink/10 bg-ink/3'
                }`}
              >
                <div className="flex items-center justify-between">
                  <strong>Chunk #{c.id}</strong>
                  <span>{c.attempts > 1 ? `retry×${c.attempts}` : ''}</span>
                </div>
                <div className="text-[11px] text-ink-dim">{c.range}</div>
                <div className="text-[11px]">
                  {c.status.toUpperCase()} {c.workerId ? `(${c.workerId})` : ''}
                </div>
              </div>
            ))}
          </div>

          {reducedOutput && (
            <div className="mt-3 p-3.5 rounded-[12px] bg-emerald-500/10 border border-emerald-500/30 text-xs font-mono">
              <strong>Reduce Output:</strong> {reducedOutput.totalInput} raw listings → {reducedOutput.deduplicated} deduplicated &amp; ranked · Top extracted skills: {reducedOutput.topSkills.join(', ')}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-2">
          <MonoLabel className="text-[10px] uppercase">Coordinator Fault-Tolerance Log</MonoLabel>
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

export default MapReduceDemoPage
