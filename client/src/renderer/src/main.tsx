import { createRoot } from 'react-dom/client'
import { Dashboard } from './components/Dashboard'
import { HostStatus } from './components/HostStatus'
import { SessionRoute } from './components/SessionWindow'
import './styles.css'

const view = window.location.hash.slice(1)
const root = document.getElementById('root')
if (!root) throw new Error('Missing renderer root')

createRoot(root).render(
  view === 'session' ? <SessionRoute /> : view === 'status' ? <HostStatus /> : <Dashboard />
)
