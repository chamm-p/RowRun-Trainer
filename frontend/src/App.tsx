import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import HistoryPage from './pages/History'
import Home from './pages/Home'
import Live from './pages/Live'
import Progress from './pages/Progress'
import Train from './pages/Train'

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="train" element={<Train />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="progress" element={<Progress />} />
      </Route>
      {/* Live-Ansicht im Vollbild, ohne Navigation */}
      <Route path="/live/:kind" element={<Live />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
