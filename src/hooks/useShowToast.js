import { useContext } from 'react'
import { ToastContext } from '../context/contexts.js'

// Returns the stable showToast(message) function.
export function useShowToast() {
  const showToast = useContext(ToastContext)
  if (!showToast) throw new Error('useShowToast must be used inside ToastProvider')
  return showToast
}
