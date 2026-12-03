import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { ipc, type DesktopApi } from '../shared/desktop'

function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.removeListener(channel, handler) }
}

const desktop: DesktopApi = {
  dashboard: () => ipcRenderer.invoke(ipc.dashboard),
  onState: (listener) => listen(ipc.state, listener),
  connect: (target, password) => ipcRenderer.invoke(ipc.connect, target, password),
  password: (value) => ipcRenderer.invoke(ipc.password, value),
  settings: (value) => ipcRenderer.invoke(ipc.settings, value),
  copyCode: () => ipcRenderer.invoke(ipc.copyCode),
  minimize: () => ipcRenderer.send(ipc.minimize),
  close: () => ipcRenderer.send(ipc.close),
  session: () => ipcRenderer.invoke(ipc.session),
  attach: (sessionId) => ipcRenderer.invoke(ipc.attach, sessionId),
  sendSignal: (sessionId, signal) => ipcRenderer.send(ipc.sendSignal, sessionId, signal),
  onSignal: (listener) => listen(ipc.receiveSignal, listener),
  hangUp: (sessionId, reason = 'user', captureFailure) => ipcRenderer.send(ipc.hangUp, sessionId, reason, captureFailure),
  connected: (sessionId) => ipcRenderer.send(ipc.connected, sessionId),
  capability: (sessionId) => ipcRenderer.invoke(ipc.capability, sessionId),
  input: (sessionId, command) => ipcRenderer.send(ipc.input, sessionId, command),
  onInputBlocked: (listener) => listen(ipc.inputBlocked, listener),
  fullscreen: (value) => ipcRenderer.send(ipc.fullscreen, value),
  onFullscreen: (listener) => listen(ipc.fullscreenChanged, listener)
}

contextBridge.exposeInMainWorld('desktop', desktop)
