import { useCallback, useEffect, useRef, useState } from 'react'
import { ToastContext } from './contexts.js'

const TOAST_MS = 2800

// Short "saved"/"sent" messages. Kept apart from the app data, so showing one
// re-renders only the toast itself, not every page that reads app data
// (performance review, 3 Dec). Errors a student must act on are shown inline
// next to the control instead (bug #25).
export function ToastProvider({ children }) {
  const [toast, setToast] = useState('')
  const timer = useRef(null)

  const showToast = useCallback((message) => {
    setToast(message)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), TOAST_MS)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </ToastContext.Provider>
  )
}
