import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { DataProvider } from '../context/DataContext.jsx'
import { ToastProvider } from '../context/ToastContext.jsx'

export default function ProtectedRoute() {
  const { session, loading } = useAuth()

  if (loading) {
    return (
      <div className="boot">
        <p>Restoring your session…</p>
      </div>
    )
  }

  if (!session) {
    return <Navigate to="/login" replace />
  }

  return (
    <ToastProvider>
      <DataProvider>
        <Outlet />
      </DataProvider>
    </ToastProvider>
  )
}
