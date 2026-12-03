import { MonitorUp, PhoneOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatCode } from '../../../../../shared/signaling'
import type { SessionInfo } from '../../../shared/desktop'

export function HostStatus() {
  const [info, setInfo] = useState<SessionInfo | null>(null)
  useEffect(() => { void window.desktop.session().then(setInfo) }, [])
  if (!info) return null

  return (
    <div className="host-status">
      <span className="host-status-icon"><MonitorUp size={16} /></span>
      <div className="host-status-copy" role="status">正在被 <b>{formatCode(info.peerCode)}</b> 远程控制</div>
      <button type="button" onClick={() => window.desktop.hangUp(info.sessionId)}>
        <PhoneOff size={13} />立即断开
      </button>
    </div>
  )
}
