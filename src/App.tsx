import { useEffect, useMemo, useRef, useState } from 'react'
import { calculateLoan } from './calc'
import type { LoanInput, LoanResult, RateEntry, ScheduleEntry } from './types'
import { formatDate, formatPLN, formatPct } from './format'
import {
  ALL_TENORS,
  anyTenorStale,
  Tenor,
  detectTenorFromFilename,
  fetchTenor,
  loadAutoFetch,
  loadRates,
  parseImportedFile,
  RateStore,
  saveAutoFetch,
  saveRates,
  tenorStatus,
} from './wibor'

// ── Helpers ────────────────────────────────────────────────────────

type ToastKind = 'ok' | 'error' | 'info'
type Toast = { id: number; text: string; kind: ToastKind }

const WIBOR_TENORS: { value: Tenor; label: string }[] = [
  { value: '3M', label: 'WIBOR 3M' },
  { value: '6M', label: 'WIBOR 6M' },
  { value: '1M', label: 'WIBOR 1M' },
]

const REPAYMENT_TYPES = [
  { value: 'annuity', label: 'Raty równe' },
  { value: 'decreasing', label: 'Raty malejące' },
]

const RESULT_TABS = [
  { id: 'summary', label: 'Podsumowanie' },
  { id: 'schedule', label: 'Harmonogram' },
  { id: 'compare', label: 'Porównanie' },
  { id: 'benefit', label: 'Korzyść' },
  { id: 'calc', label: 'Obliczenia' },
  { id: 'report', label: 'Raport' },
]

const SCHEDULE_FILTERS = [
  { id: 'all', label: 'Wszystkie' },
  { id: 'past', label: 'Przeszłe' },
  { id: 'future', label: 'Przyszłe' },
]

// ── Form state ─────────────────────────────────────────────────────

interface FormState {
  loanType: 'mortgage' | 'cash'
  loanAmount: number
  margin: number
  loanPeriodMonths: number
  startDate: string
  paymentDay: number
  bridgeMargin: number
  bridgeEndDate: string
  wiborTenor: Tenor
  manualRate: string
  nbpRate: string
  interestMethod: '360' | '365'
  repaymentType: 'annuity' | 'decreasing'
}

const DEFAULT_FORM: FormState = {
  loanType: 'mortgage',
  loanAmount: 300000,
  margin: 2.0,
  loanPeriodMonths: 360,
  startDate: '2018-01-01',
  paymentDay: 15,
  bridgeMargin: 0,
  bridgeEndDate: '',
  wiborTenor: '3M',
  manualRate: '',
  nbpRate: '5.75',
  interestMethod: '360',
  repaymentType: 'annuity',
}

// ── App ────────────────────────────────────────────────────────────

export default function App() {
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [rates, setRates] = useState<RateStore>(() => loadRates())
  const [autoFetch, setAutoFetchState] = useState<boolean>(() => loadAutoFetch())
  const [result, setResult] = useState<LoanResult | null>(null)
  const [lastInput, setLastInput] = useState<LoanInput | null>(null)
  const [leftTab, setLeftTab] = useState<'params' | 'wibor'>('params')
  const [resultTab, setResultTab] = useState('summary')
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(0)
  const autoRanRef = useRef(false)

  useEffect(() => { saveRates(rates) }, [rates])
  useEffect(() => { saveAutoFetch(autoFetch) }, [autoFetch])

  const log = (text: string, kind: ToastKind = 'info') => {
    const id = ++toastId.current
    setToasts(t => [...t, { id, text, kind }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 4000)
  }

  useEffect(() => {
    if (autoRanRef.current) return
    if (!autoFetch) return
    if (!anyTenorStale(rates)) return
    autoRanRef.current = true
    log('Auto-aktualizacja stawek WIBOR…', 'info')
    ;(async () => {
      const next: RateStore = { ...rates }
      for (const t of ALL_TENORS) {
        try {
          const entries = await fetchTenor(t)
          if (entries.length) {
            next[t] = entries
            log(`WIBOR ${t}: ${entries.length} stawek`, 'ok')
          }
        } catch (e: any) {
          log(`Błąd ${t}: ${e?.message || e}`, 'error')
        }
      }
      setRates(next)
    })()
  }, [autoFetch])

  const setField = <K extends keyof FormState>(key: K, val: FormState[K]) =>
    setForm(f => ({ ...f, [key]: val }))

  const ratesForTenor = rates[form.wiborTenor]

  const calculate = () => {
    let wd: { date: string; rate: number }[] | null
    if (form.loanType === 'cash') {
      const nbp = Number(form.nbpRate)
      if (!isFinite(nbp) || nbp <= 0) { log('Podaj stopę referencyjną NBP', 'error'); return }
      wd = [{ date: '2000-01-01', rate: nbp }]
    } else {
      wd = ratesForTenor.length
        ? ratesForTenor
        : form.manualRate
          ? [{ date: '2000-01-01', rate: Number(form.manualRate) }]
          : null
      if (!wd) { log('Podaj stawkę WIBOR ręcznie lub zaimportuj dane', 'error'); return }
    }

    const input: LoanInput = {
      loanAmount: Number(form.loanAmount),
      margin: Number(form.margin),
      loanPeriodMonths: Number(form.loanPeriodMonths),
      startDate: new Date(form.startDate),
      paymentDay: Number(form.paymentDay),
      bridgeMargin: Number(form.bridgeMargin),
      bridgeEndDate: form.bridgeEndDate ? new Date(form.bridgeEndDate) : null,
      wiborTenor: form.wiborTenor,
      wiborData: wd,
      interestBase: Number(form.interestMethod),
      repaymentType: form.repaymentType,
      loanType: form.loanType,
      rateLabel: form.loanType === 'cash' ? 'stopa NBP' : 'WIBOR',
    }
    const r = calculateLoan(input)
    if (r) {
      setResult(r)
      setLastInput(input)
      log('Obliczono', 'ok')
    } else {
      log('Brak danych', 'error')
    }
  }

  return (
    <div className="app">
      <aside className="panel">
        <div className="tabs">
          <button className={`tab ${leftTab === 'params' ? 'active' : ''}`} onClick={() => setLeftTab('params')}>Parametry</button>
          <button className={`tab ${leftTab === 'wibor' ? 'active' : ''}`} onClick={() => setLeftTab('wibor')}>Stawki WIBOR</button>
        </div>
        {leftTab === 'params' ? (
          <ParamsForm form={form} setField={setField} ratesAvailable={ratesForTenor.length > 0} onCalc={calculate} openWibor={() => setLeftTab('wibor')} />
        ) : (
          <WiborPanel rates={rates} setRates={setRates} autoFetch={autoFetch} setAutoFetch={setAutoFetchState} log={log} />
        )}
      </aside>
      <main className="main">
        {!result ? (
          <div className="placeholder">Wprowadź dane i kliknij „Oblicz”</div>
        ) : (
          <>
            <div className="tabs">
              {RESULT_TABS.map(t => (
                <button key={t.id} className={`tab ${resultTab === t.id ? 'active' : ''}`} onClick={() => setResultTab(t.id)}>{t.label}</button>
              ))}
            </div>
            {(() => {
              const rateLabel = lastInput?.rateLabel ?? 'WIBOR'
              return <>
                {resultTab === 'summary' && <Summary r={result} rateLabel={rateLabel} />}
                {resultTab === 'schedule' && <Schedule r={result} rateLabel={rateLabel} />}
                {resultTab === 'compare' && <Compare r={result} rateLabel={rateLabel} />}
                {resultTab === 'benefit' && <Benefit r={result} rateLabel={rateLabel} />}
                {resultTab === 'calc' && lastInput && <Calculations r={result} inp={lastInput} />}
                {resultTab === 'report' && lastInput && <Report r={result} inp={lastInput} />}
              </>
            })()}
          </>
        )}
      </main>
      <div className="toast-wrap">
        {toasts.map(t => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </div>
  )
}

// ── Params form ────────────────────────────────────────────────────

function ParamsForm({ form, setField, ratesAvailable, onCalc, openWibor }: {
  form: FormState
  setField: <K extends keyof FormState>(key: K, val: FormState[K]) => void
  ratesAvailable: boolean
  onCalc: () => void
  openWibor: () => void
}) {
  const N = (k: keyof FormState, label: string) => (
    <div className="field" key={k}>
      <label>{label}</label>
      <input type="number" value={String(form[k])} onChange={e => setField(k, Number(e.target.value) as any)} />
    </div>
  )
  const D = (k: keyof FormState, label: string) => (
    <div className="field" key={k}>
      <label>{label}</label>
      <input type="date" value={String(form[k])} onChange={e => setField(k, e.target.value as any)} />
    </div>
  )

  const isCash = form.loanType === 'cash'

  return (
    <div className="stack">
      <div className="field">
        <label>Rodzaj kredytu</label>
        <select value={form.loanType} onChange={e => setField('loanType', e.target.value as 'mortgage' | 'cash')}>
          <option value="mortgage">Hipoteczny (WIBOR + marża)</option>
          <option value="cash">Gotówkowy (stopa NBP + marża)</option>
        </select>
      </div>
      {N('loanAmount', 'Kwota kredytu (PLN)')}
      {N('margin', 'Marża (%)')}
      {N('loanPeriodMonths', 'Okres (miesiące)')}
      {isCash ? (
        <div className="field">
          <label>Stopa referencyjna NBP (%)</label>
          <input type="number" step="0.01" placeholder="np. 5.75" value={form.nbpRate} onChange={e => setField('nbpRate', e.target.value)} />
        </div>
      ) : (
        <div className="field">
          <label>WIBOR</label>
          <select value={form.wiborTenor} onChange={e => setField('wiborTenor', e.target.value as Tenor)}>
            {WIBOR_TENORS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      )}
      <div className="field">
        <label>Rodzaj rat</label>
        <select value={form.repaymentType} onChange={e => setField('repaymentType', e.target.value as 'annuity' | 'decreasing')}>
          {REPAYMENT_TYPES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      <div className="field">
        <label>Naliczanie odsetek</label>
        <select value={form.interestMethod} onChange={e => setField('interestMethod', e.target.value as '360' | '365')}>
          <option value="360">360 dni</option>
          <option value="365">365 dni</option>
        </select>
      </div>
      {D('startDate', 'Data rozpoczęcia')}
      {N('paymentDay', 'Dzień spłaty')}
      {!isCash && N('bridgeMargin', 'Marża pomostowa (%)')}
      {!isCash && form.bridgeMargin > 0 && D('bridgeEndDate', 'Koniec pomostowej')}
      {!isCash && !ratesAvailable && (
        <>
          <div className="field">
            <label>Stawka WIBOR (%) — ręcznie</label>
            <input type="number" step="0.01" placeholder="np. 5.85" value={form.manualRate} onChange={e => setField('manualRate', e.target.value)} />
          </div>
          <div className="card card-warning">
            <div className="muted">Stała stawka — obliczenie zakłada niezmienną wartość WIBOR przez cały okres. Aby uwzględnić historyczne zmiany, pobierz lub zaimportuj dane.</div>
            <div className="flex-end" style={{ marginTop: 8 }}>
              <button className="btn btn-xs" onClick={openWibor}>Stawki WIBOR →</button>
            </div>
          </div>
        </>
      )}
      {isCash && (
        <div className="card card-info">
          <div className="muted">Tryb gotówkowy: obliczenie zakłada stałą stopę referencyjną NBP przez cały okres umowy. Marża + stopa NBP = oprocentowanie roczne kredytu.</div>
        </div>
      )}
      <button className="btn btn-primary btn-block" onClick={onCalc}>Oblicz</button>
    </div>
  )
}

// ── WIBOR panel (importer) ─────────────────────────────────────────

function WiborPanel({ rates, setRates, autoFetch, setAutoFetch, log }: {
  rates: RateStore
  setRates: (r: RateStore) => void
  autoFetch: boolean
  setAutoFetch: (v: boolean) => void
  log: (text: string, kind?: ToastKind) => void
}) {
  const [busy, setBusy] = useState<Tenor | 'all' | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importTargetRef = useRef<Tenor | null>(null)

  const doFetch = async (tenor: Tenor) => {
    setBusy(tenor)
    try {
      log(`Pobieram WIBOR ${tenor}…`, 'info')
      const entries = await fetchTenor(tenor)
      if (!entries.length) { log('Brak danych', 'error'); return }
      setRates({ ...rates, [tenor]: entries })
      log(`WIBOR ${tenor}: ${entries.length} stawek`, 'ok')
    } catch (e: any) {
      log(`Błąd pobierania: ${e?.message || e}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const fetchAll = async () => {
    setBusy('all')
    for (const t of ALL_TENORS) {
      try {
        log(`Pobieram WIBOR ${t}…`, 'info')
        const entries = await fetchTenor(t)
        if (entries.length) {
          setRates({ ...rates, [t]: entries })
          log(`WIBOR ${t}: ${entries.length} stawek`, 'ok')
        }
      } catch (e: any) {
        log(`Błąd ${t}: ${e?.message || e}`, 'error')
      }
    }
    setBusy(null)
  }

  const startImport = (tenor: Tenor) => {
    importTargetRef.current = tenor
    fileInputRef.current?.click()
  }

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const target = importTargetRef.current
    if (!target) return
    const detected = detectTenorFromFilename(file.name)
    if (detected && detected !== target) {
      log(`Plik "${file.name}" zawiera dane WIBOR ${detected}, a nie ${target}`, 'error')
      return
    }
    try {
      const entries = await parseImportedFile(file)
      if (!entries.length) { log('Brak danych w pliku', 'error'); return }
      setRates({ ...rates, [target]: entries })
      log(`WIBOR ${target}: zaimportowano ${entries.length} stawek`, 'ok')
    } catch (err: any) {
      log(`Błąd importu: ${err?.message || err}`, 'error')
    }
  }

  return (
    <div className="stack">
      <div className="card">
        <div className="muted">Historyczne stawki WIBOR potrzebne do obliczeń. Pobierz aktualne dane jednym kliknięciem albo zaimportuj plik CSV/JSON.</div>
        <label className="flex-row" style={{ marginTop: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={autoFetch} onChange={e => setAutoFetch(e.target.checked)} />
          <span>Auto-aktualizacja przy starcie (gdy dane starsze niż 14 dni)</span>
        </label>
        <div className="flex-end" style={{ marginTop: 8 }}>
          <button className="btn btn-primary btn-xs" disabled={busy !== null} onClick={fetchAll}>
            {busy === 'all' ? 'Pobieranie…' : 'Pobierz wszystkie'}
          </button>
        </div>
      </div>
      {ALL_TENORS.map(t => {
        const s = tenorStatus(rates[t])
        return (
          <div className="card" key={t}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong>WIBOR {t}</strong>
              <span className={`muted ${s.fresh ? 'kv-value success' : ''}`} style={{ fontSize: 11 }}>
                {s.fresh ? 'świeże' : s.count > 0 ? 'stare' : ''}
              </span>
            </div>
            <div className="muted">
              {s.count > 0 ? `${s.count} stawek · do ${s.lastDate} · ostatnia ${formatPct(s.lastRate)}` : 'brak danych'}
            </div>
            <div className="flex-row" style={{ marginTop: 8 }}>
              <button className="btn btn-primary btn-xs" disabled={busy !== null} onClick={() => doFetch(t)}>
                {busy === t ? 'Pobieranie…' : 'Pobierz'}
              </button>
              <button className="btn btn-xs" onClick={() => startImport(t)}>Importuj z pliku</button>
            </div>
          </div>
        )
      })}
      <input ref={fileInputRef} type="file" accept=".csv,.json" style={{ display: 'none' }} onChange={onFileChange} />
    </div>
  )
}

// ── Result views ───────────────────────────────────────────────────

const KV = ({ label, value, color }: { label: string; value: string; color?: 'success' | 'error' | 'warning' | 'info' }) => (
  <div className="row">
    <span className="kv-label">{label}</span>
    <span className={`kv-value ${color ?? ''}`}>{value}</span>
  </div>
)

function Stats({ items }: { items: { title: string; value: string; color?: 'success' | 'error' | 'warning' | 'info' }[] }) {
  return (
    <div className="stats">
      {items.map((s, i) => (
        <div className="stat" key={i}>
          <div className="stat-title">{s.title}</div>
          <div className={`stat-value ${s.color ?? ''}`}>{s.value}</div>
        </div>
      ))}
    </div>
  )
}

function Card({ title, children, color }: { title?: string; children: React.ReactNode; color?: 'info' | 'warning' | 'success' }) {
  return (
    <div className={`card ${color ? `card-${color}` : ''}`}>
      {title && <div className="card-title">{title}</div>}
      {children}
    </div>
  )
}

function Summary({ r, rateLabel }: { r: LoanResult; rateLabel: string }) {
  return (
    <>
      <Stats items={[
        { title: 'Korzyść całkowita', value: formatPLN(r.overpaidInterest + r.futureSavings), color: 'success' },
        { title: 'Rata aktualna', value: formatPLN(r.currentInstallment) },
        { title: `Rata bez ${rateLabel}`, value: formatPLN(r.installmentNoWibor), color: 'info' },
        { title: `Rata bez ${rateLabel} i marży`, value: formatPLN(r.installmentNoRate), color: 'success' },
      ]} />
      <Card title="Dotychczasowe">
        <KV label="Zapłacono łącznie" value={formatPLN(r.pastTotalPaid)} />
        <KV label="Kapitał" value={formatPLN(r.pastPrincipalPaid)} />
        <KV label="Odsetki" value={formatPLN(r.pastInterestTotal)} />
        <KV label={`w tym ${rateLabel}`} value={formatPLN(r.pastInterestWibor)} color="warning" />
        <KV label="w tym marża" value={formatPLN(r.pastInterestMargin)} color="warning" />
        <KV label="Rat zapłaconych" value={String(r.pastInstallmentsCount)} />
      </Card>
      <Card title="Przyszłe">
        <KV label="Do zapłaty" value={formatPLN(r.futureTotalToPay)} />
        <KV label="Kapitał do spłaty" value={formatPLN(r.futureTotalToPay - r.futureInterestTotal)} />
        <KV label="Odsetki przyszłe" value={formatPLN(r.futureInterestTotal)} />
        <KV label={`w tym ${rateLabel}`} value={formatPLN(r.futureInterestWibor)} color="warning" />
        <KV label="w tym marża" value={formatPLN(r.futureInterestMargin)} color="warning" />
        <KV label="Rat pozostałych" value={String(r.futureInstallmentsCount)} />
      </Card>
    </>
  )
}

function Schedule({ r, rateLabel }: { r: LoanResult; rateLabel: string }) {
  const [filter, setFilter] = useState<'all' | 'past' | 'future'>('all')
  const [page, setPage] = useState(0)
  const pageSize = 30

  const filtered = useMemo(() => (
    filter === 'past' ? r.schedule.filter(x => x.isPast) :
    filter === 'future' ? r.schedule.filter(x => !x.isPast) :
    r.schedule
  ), [r, filter])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const pageData = filtered.slice(page * pageSize, (page + 1) * pageSize)

  useEffect(() => { setPage(0) }, [filter])

  return (
    <>
      <div className="tabs" style={{ marginBottom: 12 }}>
        {SCHEDULE_FILTERS.map(f => (
          <button key={f.id} className={`tab ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id as any)}>
            {f.label} {f.id === 'all' && `(${r.schedule.length})`}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Data</th>
            <th className="r">Rata</th>
            <th className="r">Kapitał</th>
            <th className="r">Odsetki</th>
            <th className="r">{rateLabel} %</th>
            <th className="r">Saldo</th>
          </tr>
        </thead>
        <tbody>
          {pageData.map(x => (
            <tr key={x.number} style={{ opacity: x.isPast ? 0.7 : 1 }}>
              <td>{x.number}</td>
              <td>{formatDate(x.date)}</td>
              <td className="r">{formatPLN(x.installment)}</td>
              <td className="r">{formatPLN(x.principal)}</td>
              <td className="r">{formatPLN(x.interestTotal)}</td>
              <td className="r">{formatPct(x.wiborRate)}</td>
              <td className="r">{formatPLN(x.remainingBalance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pagination">
        <button disabled={page === 0} onClick={() => setPage(p => p - 1)}>‹</button>
        <span>{page + 1} / {pageCount}</span>
        <button disabled={page + 1 >= pageCount} onClick={() => setPage(p => p + 1)}>›</button>
      </div>
    </>
  )
}

function Compare({ r, rateLabel }: { r: LoanResult; rateLabel: string }) {
  return (
    <>
      <Stats items={[
        { title: 'Nadpłacone odsetki', value: formatPLN(r.overpaidInterest), color: 'error' },
        { title: 'Przyszłe oszczędności', value: formatPLN(r.futureSavings), color: 'success' },
      ]} />
      <Card title="Przeszłość">
        <KV label={`Zapłacone z ${rateLabel}`} value={formatPLN(r.pastTotalPaid)} />
        <KV label={`Zapłacone bez ${rateLabel}`} value={formatPLN(r.pastTotalPaidNoWibor)} />
        <KV label={`Nadpłata (${rateLabel})`} value={formatPLN(r.overpaidInterest)} color="error" />
        <KV label={`Nadpłata (${rateLabel} + marża)`} value={formatPLN(r.overpaidWithMargin)} color="error" />
      </Card>
      <Card title="Przyszłość">
        <KV label={`Do zapłaty z ${rateLabel}`} value={formatPLN(r.futureTotalToPay)} />
        <KV label={`Do zapłaty bez ${rateLabel}`} value={formatPLN(r.futureTotalNoWibor)} />
        <KV label="Oszczędność" value={formatPLN(r.futureSavings)} color="success" />
      </Card>
      <Card title="Porównanie rat">
        <KV label="Rata aktualna" value={formatPLN(r.currentInstallment)} />
        <KV label={`Rata bez ${rateLabel}`} value={formatPLN(r.installmentNoWibor)} color="info" />
        <KV label="Rata sam kapitał" value={formatPLN(r.installmentNoRate)} color="success" />
      </Card>
    </>
  )
}

function Benefit({ r, rateLabel }: { r: LoanResult; rateLabel: string }) {
  return (
    <>
      <Stats items={[
        { title: `Korzyść łączna (${rateLabel})`, value: formatPLN(r.overpaidInterest + r.futureSavings), color: 'success' },
        { title: `Korzyść łączna (${rateLabel} + marża)`, value: formatPLN(r.overpaidWithMargin + r.futureSavingsWithMargin), color: 'success' },
      ]} />
      <Card title="Nadpłacone dotychczas">
        <KV label={`Nadpłata z tytułu ${rateLabel}`} value={formatPLN(r.overpaidInterest)} color="error" />
        <KV label={`Nadpłata z tytułu ${rateLabel} + marża`} value={formatPLN(r.overpaidWithMargin)} color="error" />
      </Card>
      <Card title="Przyszłe oszczędności">
        <KV label={`Oszczędność (${rateLabel})`} value={formatPLN(r.futureSavings)} color="success" />
        <KV label={`Oszczędność (${rateLabel} + marża)`} value={formatPLN(r.futureSavingsWithMargin)} color="success" />
      </Card>
      <Card title="Różnica w racie miesięcznej">
        <KV label="Rata aktualna" value={formatPLN(r.currentInstallment)} />
        <KV label={`Rata bez ${rateLabel}`} value={formatPLN(r.installmentNoWibor)} color="info" />
        <KV label={`Rata bez ${rateLabel} i marży`} value={formatPLN(r.installmentNoRate)} color="success" />
        <KV label={`Oszczędność miesięczna (bez ${rateLabel})`} value={formatPLN(r.currentInstallment - r.installmentNoWibor)} color="info" />
        <KV label={`Oszczędność miesięczna (bez ${rateLabel} i marży)`} value={formatPLN(r.currentInstallment - r.installmentNoRate)} color="success" />
      </Card>
    </>
  )
}

function Calculations({ r, inp }: { r: LoanResult; inp: LoanInput }) {
  const [expanded, setExpanded] = useState<number | null>(1)
  const baseDays = inp.interestBase || 360
  const tenor = inp.wiborTenor || '3M'
  const resetMonths = ({ '1M': 1, '3M': 3, '6M': 6 } as Record<string, number>)[tenor] || 3
  const repType = inp.repaymentType === 'decreasing' ? 'malejące' : 'równe (annuitetowe)'
  const isCash = inp.loanType === 'cash'
  const rateLabel = inp.rateLabel ?? 'WIBOR'
  const toggle = (n: number) => setExpanded(expanded === n ? null : n)

  return (
    <>
      <Card title="Parametry wejściowe">
        <KV label="Kwota kredytu" value={formatPLN(inp.loanAmount)} />
        <KV label="Marża banku" value={formatPct(inp.margin)} />
        <KV label="Okres" value={`${inp.loanPeriodMonths} mies.`} />
        {isCash
          ? <KV label="Stopa referencyjna NBP" value={formatPct(inp.wiborData[0]?.rate ?? 0)} />
          : <KV label="Tenor WIBOR" value={`WIBOR ${tenor} (reset co ${resetMonths} mies.)`} />
        }
        <KV label="Rodzaj rat" value={repType} />
        <KV label="Data rozpoczęcia" value={formatDate(inp.startDate)} />
        <KV label="Dzień spłaty" value={String(inp.paymentDay)} />
        <KV label="Baza odsetkowa" value={`${baseDays} dni`} />
        {!isCash && <KV label="Marża pomostowa" value={formatPct(inp.bridgeMargin)} />}
        {!isCash && inp.bridgeEndDate && <KV label="Koniec pomostowej" value={formatDate(inp.bridgeEndDate)} />}
      </Card>
      <Card title="Wzory">
        <div className="step">Odsetki = saldo × (stawka / 100) × dni_w_okresie / {baseDays}</div>
        <div className="step">Rata annuitetowa = saldo × (r × (1+r)^n) / ((1+r)^n − 1), gdzie r = stawka/100/12</div>
        <div className="step">Stawka = {rateLabel} + marża{!isCash ? ' + marża_pomostowa' : ''}</div>
        {!isCash && <div className="step">WIBOR: ostatnia znana stawka ≤ data płatności, reset co {resetMonths} mies.</div>}
        {isCash && <div className="step">Stopa NBP: stała wartość przez cały okres umowy.</div>}
      </Card>
      <div className="muted" style={{ margin: '8px 0' }}>Kliknij ratę aby rozwinąć szczegóły obliczeń</div>
      {r.schedule.map((s: ScheduleEntry) => {
        const isOpen = expanded === s.number
        const bridge = s.interestBridge > 0
        const totalRate = s.wiborRate + inp.margin + (bridge ? inp.bridgeMargin : 0)
        const prevDate = s.number === 1 ? inp.startDate : r.schedule[s.number - 2].date
        const principalBase = s.remainingBalance + s.principal

        return (
          <div className="calc-card" key={s.number} onClick={() => toggle(s.number)}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <strong>Rata #{s.number} — {formatDate(s.date)}</strong>
              <span className="muted">{formatPLN(s.installment)}</span>
            </div>
            {isOpen && (
              <div style={{ marginTop: 8 }}>
                <div className="divider" />
                <div className="step"><b>1. Okres</b></div>
                <div className="step">Od {formatDate(prevDate)} do {formatDate(s.date)} = {s.days} dni</div>
                <div className="step"><b>2. Stawka {rateLabel}</b></div>
                <div className="step">{isCash ? rateLabel : `WIBOR ${tenor}`} na dzień {formatDate(s.date)}: {formatPct(s.wiborRate)}</div>
                <div className="step"><b>3. Oprocentowanie łączne</b></div>
                <div className="step">{formatPct(s.wiborRate)} ({rateLabel}) + {formatPct(inp.margin)} (marża){bridge ? ` + ${formatPct(inp.bridgeMargin)} (pomostowa)` : ''} = {formatPct(totalRate)}</div>
                <div className="step"><b>4. Odsetki {rateLabel}</b></div>
                <div className="step">{formatPLN(principalBase)} × {formatPct(s.wiborRate)} × {s.days} / {baseDays} = {formatPLN(s.interestWibor)}</div>
                <div className="step"><b>5. Odsetki marża</b></div>
                <div className="step">{formatPLN(principalBase)} × {formatPct(inp.margin)} × {s.days} / {baseDays} = {formatPLN(s.interestMargin)}</div>
                {bridge && (<>
                  <div className="step"><b>5b. Odsetki pomostowa</b></div>
                  <div className="step">{formatPLN(principalBase)} × {formatPct(inp.bridgeMargin)} × {s.days} / {baseDays} = {formatPLN(s.interestBridge)}</div>
                </>)}
                <div className="step"><b>6. Odsetki łącznie</b></div>
                <div className="step">{formatPLN(s.interestWibor)} + {formatPLN(s.interestMargin)}{bridge ? ` + ${formatPLN(s.interestBridge)}` : ''} = {formatPLN(s.interestTotal)}</div>
                <div className="step"><b>7. Rata i kapitał</b></div>
                <div className="step">
                  {inp.repaymentType === 'decreasing'
                    ? `Kapitał = saldo / pozostałe raty = ${formatPLN(principalBase)} / ${inp.loanPeriodMonths - s.number + 1} = ${formatPLN(s.principal)}`
                    : `Rata annuitetowa = ann(${formatPLN(principalBase)}, ${formatPct(totalRate)}, ${inp.loanPeriodMonths - s.number + 1}) = ${formatPLN(s.installment)}, kapitał = ${formatPLN(s.installment)} − ${formatPLN(s.interestTotal)} = ${formatPLN(s.principal)}`
                  }
                </div>
                <div className="step"><b>8. Saldo po racie</b></div>
                <div className="step">{formatPLN(principalBase)} − {formatPLN(s.principal)} = {formatPLN(s.remainingBalance)}</div>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

function Report({ r, inp }: { r: LoanResult; inp: LoanInput }) {
  const totalBenefit = r.overpaidInterest + r.futureSavings
  const totalBenefitWithMargin = r.overpaidWithMargin + r.futureSavingsWithMargin
  const isCash = inp.loanType === 'cash'
  const rateLabel = inp.rateLabel ?? 'WIBOR'

  const reportData = {
    loanType: isCash ? 'gotówkowy' : 'hipoteczny',
    loanAmount: inp.loanAmount,
    startDate: inp.startDate.toISOString().slice(0, 10),
    loanPeriodMonths: inp.loanPeriodMonths,
    referenceRate: isCash ? inp.wiborData[0]?.rate : inp.wiborTenor,
    margin: inp.margin,
    overpaidInterest: r.overpaidInterest,
    futureSavings: r.futureSavings,
    overpaidWithMargin: r.overpaidWithMargin,
    futureSavingsWithMargin: r.futureSavingsWithMargin,
    currentInstallment: r.currentInstallment,
    installmentNoReference: r.installmentNoWibor,
    installmentNoRate: r.installmentNoRate,
    totalBenefit,
    totalBenefitWithMargin,
  }

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(reportData, null, 2))
    } catch {
      /* clipboard niedostępny */
    }
  }

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `raport-${isCash ? 'gotowkowy' : 'wibor'}-${reportData.startDate}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <Stats items={[
        { title: 'Kwota zwrotu od banku', value: formatPLN(r.overpaidInterest), color: 'error' },
        { title: 'Dodatkowe korzyści', value: formatPLN(r.futureSavings), color: 'success' },
        { title: `Nowa rata (bez ${rateLabel})`, value: formatPLN(r.installmentNoWibor), color: 'info' },
      ]} />
      <Card title="Analiza prawno-finansowa">
        <KV label="Rodzaj kredytu" value={isCash ? 'gotówkowy' : 'hipoteczny'} />
        <KV label="Kwota kredytu" value={formatPLN(inp.loanAmount)} />
        <KV label="Okres kredytowania" value={`${inp.loanPeriodMonths} mies.`} />
        <KV label={isCash ? 'Stopa NBP' : 'WIBOR'} value={isCash ? formatPct(inp.wiborData[0]?.rate ?? 0) : inp.wiborTenor} />
        <KV label="Marża banku" value={formatPct(inp.margin)} />
        <KV label={`Korzyść łączna (${rateLabel})`} value={formatPLN(totalBenefit)} color="success" />
        <KV label={`Korzyść łączna (${rateLabel} + marża)`} value={formatPLN(totalBenefitWithMargin)} color="success" />
        <KV label="Rata aktualna" value={formatPLN(r.currentInstallment)} />
        <KV label={`Rata bez ${rateLabel}`} value={formatPLN(r.installmentNoWibor)} color="info" />
        <KV label={`Rata bez ${rateLabel} i marży`} value={formatPLN(r.installmentNoRate)} color="success" />
      </Card>
      <div className="flex-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" onClick={downloadJson}>Pobierz raport (JSON)</button>
        <button className="btn" onClick={copyJson}>Kopiuj JSON</button>
      </div>
    </>
  )
}
