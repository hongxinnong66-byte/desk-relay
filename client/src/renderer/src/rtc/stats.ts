export type ConnectionStats = {
  rtt: number | null
  fps: number | null
  width: number | null
  height: number | null
}

export const emptyStats: ConnectionStats = { rtt: null, fps: null, width: null, height: null }

export class StatsReader {
  private previous?: { id: string; timestamp: number; frames: number }

  constructor(private readonly peer: RTCPeerConnection) {}

  async read(): Promise<ConnectionStats> {
    const reports = await this.peer.getStats()
    let inbound: RTCInboundRtpStreamStats | undefined
    let pairId: string | undefined
    let fallback: RTCIceCandidatePairStats | undefined
    reports.forEach((report: RTCStats) => {
      if (report.type === 'transport') pairId ??= (report as RTCTransportStats).selectedCandidatePairId
      if (report.type === 'candidate-pair') {
        const pair = report as RTCIceCandidatePairStats
        if (pair.nominated && pair.state === 'succeeded') fallback ??= pair
      }
      if (report.type === 'inbound-rtp' && (report as RTCInboundRtpStreamStats).kind === 'video') {
        inbound = report as RTCInboundRtpStreamStats
      }
    })
    const pair = (pairId ? reports.get(pairId) as RTCIceCandidatePairStats | undefined : undefined) ?? fallback
    const rtt = pair?.currentRoundTripTime
    const old = this.previous
    let fps = inbound?.framesPerSecond ?? null
    if (inbound && inbound.framesDecoded !== undefined) {
      if (fps === null && old?.id === inbound.id && inbound.timestamp > old.timestamp) {
        fps = Math.max(0, (inbound.framesDecoded - old.frames) * 1000 / (inbound.timestamp - old.timestamp))
      }
      this.previous = { id: inbound.id, timestamp: inbound.timestamp, frames: inbound.framesDecoded }
    }
    return {
      rtt: rtt === undefined ? null : Math.round(rtt * 1000),
      fps: fps === null ? null : Math.round(fps),
      width: inbound?.frameWidth ?? null,
      height: inbound?.frameHeight ?? null
    }
  }
}
