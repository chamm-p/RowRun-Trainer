import { useEffect, useState } from 'react'

// iPhone (hoch und quer) bekommt eine eigene, kompakte Trainingsansicht; iPad die große.
const PHONE = '(max-width: 767px), (max-height: 500px)'

export function isPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(PHONE).matches
}

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(isPhone)
  useEffect(() => {
    const m = window.matchMedia(PHONE)
    const on = () => setPhone(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

export function useLandscape(): boolean {
  const q = '(orientation: landscape)'
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setOn(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return on
}
