import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthGate, RequireAuth } from './auth/AuthGate'
import Layout from './components/Layout'
import Exercises from './pages/Exercises'
import ExtrasRun from './pages/ExtrasRun'
import HistoryPage from './pages/History'
import SessionDetail from './pages/SessionDetail'
import Home from './pages/Home'
import Live from './pages/Live'
import Login from './pages/Login'
import PlanPage from './pages/Plan'
import Progress from './pages/Progress'
import Settings from './pages/Settings'
import Setup from './pages/Setup'
import Train from './pages/Train'

export default function App() {
  return (
    <AuthGate>
      <Routes>
        <Route path="/setup" element={<Setup />} />
        <Route path="/login" element={<Login />} />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route index element={<Home />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="train" element={<Train />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="history/:id" element={<SessionDetail />} />
          <Route path="progress" element={<Progress />} />
          <Route path="exercises" element={<Exercises />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        {/* Live-Ansicht im Vollbild, ohne Navigation */}
        <Route
          path="/live/:kind"
          element={
            <RequireAuth>
              <Live />
            </RequireAuth>
          }
        />
        <Route
          path="/extras/:psId/:part/:kind"
          element={
            <RequireAuth>
              <ExtrasRun />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthGate>
  )
}
