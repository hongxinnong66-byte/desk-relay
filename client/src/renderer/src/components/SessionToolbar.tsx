import {
  Check, ChevronDown, ChevronUp, Eye, GripVertical, Keyboard, Maximize,
  Minimize, Minus, MonitorUp, MousePointer2, PhoneOff, Pin, PinOff, Scan
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { InputCapability, Shortcut } from '../../../../../shared/control'
import { formatCode, qualities, qualitySummary, type Quality } from '../../../../../shared/signaling'
import { scaleModes, type ScaleMode } from '../rtc/coordinates'
import type { ConnectionStats } from '../rtc/stats'
import { IconButton } from './IconButton'

type Props = {
  code: string
  stats: ConnectionStats
  quality: Quality
  waitingQuality: boolean
  scale: ScaleMode
  fullscreen: boolean
  controlling: boolean
  ready: boolean
  input: InputCapability | null
  onQuality: (quality: Quality) => void
  onScale: (scale: ScaleMode) => void
  onShortcut: (shortcut: Shortcut) => void
  onFullscreen: () => void
  onControl: () => void
  onDisconnect: () => void
}

const shortcuts: { id: Shortcut; name: string }[] = [
  { id: 'win', name: 'Win 键' },
  { id: 'alt-tab', name: 'Alt + Tab' },
  { id: 'task-manager', name: 'Ctrl + Shift + Esc（任务管理器）' },
  { id: 'show-desktop', name: 'Win + D（显示桌面）' }
]

export function SessionToolbar(props: Props) {
  const [open, setOpen] = useState(true)
  const [pinned, setPinned] = useState(false)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [menu, setMenu] = useState<'quality' | 'scale' | 'shortcuts' | null>(null)

  useEffect(() => {
    if (!open || !props.ready || hover || focused || pinned || menu) return
    const timer = window.setTimeout(() => setOpen(false), 2800)
    return () => window.clearTimeout(timer)
  }, [open, props.ready, hover, focused, pinned, menu])

  useEffect(() => {
    function reveal(event: MouseEvent) {
      if (event.clientY <= 12 && Math.abs(event.clientX - innerWidth / 2) < 180) setOpen(true)
    }
    window.addEventListener('mousemove', reveal)
    return () => window.removeEventListener('mousemove', reveal)
  }, [])

  function choose(action: () => void) {
    setMenu(null)
    action()
  }

  return (
    <div className="toolbar-anchor">
      {open ? (
        <div className="session-toolbar" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
          onFocusCapture={() => setFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setFocused(false)
              setMenu(null)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menu) {
              setMenu(null)
              event.stopPropagation()
            }
          }}>
          <span className="toolbar-drag" title="拖动会话窗口"><GripVertical size={14} /></span>
          <div className="peer-info">
            <span className="peer-code"><span className={`led ${props.ready ? 'online' : 'working'}`} />{formatCode(props.code)}</span>
            <dl className="session-stats">
              <div><dt className="sr-only">RTT</dt><dd data-testid="rtt">{props.stats.rtt ?? '—'} ms</dd></div>
              <div><dt className="sr-only">FPS</dt><dd data-testid="fps">{props.stats.fps ?? '—'} FPS</dd></div>
              <div><dt className="sr-only">分辨率</dt><dd data-testid="resolution">{props.stats.width && props.stats.height ? `${props.stats.width}×${props.stats.height}` : '—'}</dd></div>
            </dl>
          </div>
          <div className="toolbar-actions">
            <div className="tool-menu">
              <button className="tool-button" type="button" title="画质与帧率" aria-label="画质与帧率"
                aria-expanded={menu === 'quality'} disabled={!props.ready || props.waitingQuality}
                onClick={() => setMenu(menu === 'quality' ? null : 'quality')}>
                <MonitorUp size={16} /><span>{qualities[props.quality].label}</span><ChevronDown size={11} />
              </button>
              {menu === 'quality' && (
                <ToolMenu label="画质与帧率">
                  {(Object.keys(qualities) as Quality[]).map((quality) => (
                    <MenuOption key={quality} chosen={props.quality === quality} name={qualities[quality].label}
                      detail={qualitySummary[quality]} action={() => choose(() => props.onQuality(quality))} />
                  ))}
                </ToolMenu>
              )}
            </div>
            <div className="tool-menu">
              <IconButton label="画面缩放" aria-expanded={menu === 'scale'} onClick={() => setMenu(menu === 'scale' ? null : 'scale')}><Scan size={16} /></IconButton>
              {menu === 'scale' && (
                <ToolMenu label="画面缩放">
                  {(Object.keys(scaleModes) as ScaleMode[]).map((scale) => (
                    <MenuOption key={scale} chosen={props.scale === scale} name={scaleModes[scale]}
                      action={() => choose(() => props.onScale(scale))} />
                  ))}
                </ToolMenu>
              )}
            </div>
            <div className="tool-menu">
              <IconButton label="快捷按键" aria-expanded={menu === 'shortcuts'} disabled={!props.controlling}
                onClick={() => setMenu(menu === 'shortcuts' ? null : 'shortcuts')}><Keyboard size={17} /></IconButton>
              {menu === 'shortcuts' && props.controlling && (
                <ToolMenu label="快捷按键">
                  {shortcuts.map(({ id, name }) => <MenuOption key={id} name={name} action={() => choose(() => props.onShortcut(id))} />)}
                </ToolMenu>
              )}
            </div>
            <IconButton label={props.fullscreen ? '退出全屏' : '进入全屏'} onClick={props.onFullscreen}>
              {props.fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
            </IconButton>
            <button className={`tool-button mode-button ${props.controlling ? 'control-on' : ''}`} type="button"
              title={props.input?.detail ?? (props.controlling ? '切换为仅观看模式' : '切换为控制模式')}
              aria-pressed={props.controlling} disabled={!props.ready || !props.input?.available}
              onClick={props.onControl}>
              {props.controlling ? <MousePointer2 size={15} /> : <Eye size={16} />}
              <span>{props.controlling ? '控制模式' : '仅观看'}</span>
            </button>
            <span className="toolbar-divider" />
            <IconButton label={pinned ? '取消固定工具栏' : '固定工具栏'} aria-pressed={pinned}
              onClick={() => setPinned(!pinned)}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton>
            <IconButton label="收起工具栏" onClick={() => {
              setMenu(null)
              setHover(false)
              setFocused(false)
              setOpen(false)
            }}><ChevronUp size={16} /></IconButton>
            <IconButton label="最小化" className="session-minimize" onClick={() => window.desktop.minimize()}><Minus size={16} /></IconButton>
            <button type="button" className="tool-button disconnect" onClick={props.onDisconnect}>
              <PhoneOff size={15} /><span>断开连接</span>
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="toolbar-reveal" onMouseEnter={() => setOpen(true)}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} aria-label="展开工具栏">
          <ChevronDown size={14} />
        </button>
      )}
    </div>
  )
}

function ToolMenu({ label, children }: { label: string; children: ReactNode }) {
  return <div className="toolbar-menu" role="group" aria-label={label}>{children}</div>
}

function MenuOption({ name, detail, chosen, action }: { name: string; detail?: string; chosen?: boolean; action: () => void }) {
  return (
    <button type="button" className="menu-option" onClick={action} aria-pressed={chosen}>
      <span>{name}{detail && <small>{detail}</small>}</span>
      {chosen && <Check size={15} />}
    </button>
  )
}
