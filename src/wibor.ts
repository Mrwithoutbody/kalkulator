import type { RateEntry } from './types'
import { parseStooqCSV, daysBetween } from './calc'

export const WIBOR_BASE = 'https://raw.githubusercontent.com/obieg-zero-dev/wibor/main'

export const WIBOR_FILES: Record<string, string> = {
  '1M': 'wibor-1m.json',
  '3M': 'wibor-3m.json',
  '6M': 'wibor-6m.json',
}

export type Tenor = '1M' | '3M' | '6M'
export const ALL_TENORS: Tenor[] = ['1M', '3M', '6M']

const STORAGE_KEY = 'kalkulator.wibor.v1'
const AUTOFETCH_KEY = 'kalkulator.wibor.autofetch'
const STALE_DAYS = 14

export type RateStore = Record<Tenor, RateEntry[]>

export function loadRates(): RateStore {
  const empty: RateStore = { '1M': [], '3M': [], '6M': [] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<RateStore>
    return {
      '1M': parsed['1M'] ?? [],
      '3M': parsed['3M'] ?? [],
      '6M': parsed['6M'] ?? [],
    }
  } catch {
    return empty
  }
}

export function saveRates(rates: RateStore) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(rates))
}

export function loadAutoFetch(): boolean {
  return localStorage.getItem(AUTOFETCH_KEY) === '1'
}

export function saveAutoFetch(val: boolean) {
  localStorage.setItem(AUTOFETCH_KEY, val ? '1' : '0')
}

export function isStale(entries: RateEntry[]): boolean {
  if (!entries.length) return true
  const lastDate = entries[entries.length - 1].date
  return daysBetween(new Date(lastDate), new Date()) >= STALE_DAYS
}

export function anyTenorStale(rates: RateStore): boolean {
  return ALL_TENORS.some(t => isStale(rates[t]))
}

export interface TenorStatus {
  count: number
  lastDate: string | null
  fresh: boolean
  lastRate: number
}

export function tenorStatus(entries: RateEntry[]): TenorStatus {
  if (!entries.length) return { count: 0, lastDate: null, fresh: false, lastRate: 0 }
  const lastDate = entries[entries.length - 1].date
  const fresh = daysBetween(new Date(lastDate), new Date()) < 14
  return { count: entries.length, lastDate, fresh, lastRate: entries[entries.length - 1].rate }
}

export async function fetchTenor(tenor: Tenor): Promise<RateEntry[]> {
  const url = `${WIBOR_BASE}/${WIBOR_FILES[tenor]}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
  const raw = (await res.json()) as { d: string; r: number }[]
  return raw.map(e => ({ date: e.d, rate: e.r }))
}

export function detectTenorFromFilename(filename: string): Tenor | null {
  const fn = filename.toLowerCase()
  if (fn.includes('wibor1m') || fn.includes('wibor_1m') || fn.includes('wibor-1m') || fn.includes('plopln1m')) return '1M'
  if (fn.includes('wibor3m') || fn.includes('wibor_3m') || fn.includes('wibor-3m') || fn.includes('plopln3m')) return '3M'
  if (fn.includes('wibor6m') || fn.includes('wibor_6m') || fn.includes('wibor-6m') || fn.includes('plopln6m')) return '6M'
  return null
}

export async function parseImportedFile(file: File): Promise<RateEntry[]> {
  const text = await file.text()
  if (file.name.endsWith('.json')) {
    const raw = JSON.parse(text) as { d: string; r: number }[]
    return raw.map(e => ({ date: e.d, rate: e.r }))
  }
  return parseStooqCSV(text)
}
