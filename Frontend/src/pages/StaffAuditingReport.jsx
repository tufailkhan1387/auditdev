import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import toast from 'react-hot-toast'
import { TrendingUp, Calendar, ShoppingBag, FolderTree, ChevronDown, Award, Star, Eye, X } from 'lucide-react'
import { reportService, categoryService, shopService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'
import ModalPortal from '../components/ModalPortal'
import { useI18n } from '../i18n.jsx'

const StaffAuditingReport = () => {
  const { t } = useI18n()
  const [loading, setLoading] = useState(false)
  const [reportData, setReportData] = useState([])
  const [shops, setShops] = useState([])
  const [categories, setCategories] = useState([])
  // Only the latest filter request may update the table (older, slower responses are ignored)
  const latestRequestRef = useRef(0)
  // "Details": one staff's audits / points / bonus per month of a year
  const [detailsStaff, setDetailsStaff] = useState(null)
  const [detailsYear, setDetailsYear] = useState(new Date().getFullYear())
  const [detailsData, setDetailsData] = useState(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const latestDetailsRef = useRef(0)

  const [filters, setFilters] = useState({
    shopId: 'all',
    categoryId: '',
    startDate: '',
    endDate: ''
  })

  useEffect(() => {
    fetchShops()
    fetchCategories()
  }, [])

  useEffect(() => {
    if (filters.shopId) {
      fetchPerformance()
    } else {
      setReportData([])
      setLoading(false)
    }
  }, [filters.shopId, filters.categoryId, filters.startDate, filters.endDate])

  useEffect(() => {
    if (detailsStaff) fetchYearlyDetails()
  }, [detailsStaff, detailsYear])

  const fetchYearlyDetails = async () => {
    const requestId = ++latestDetailsRef.current
    try {
      setDetailsLoading(true)
      setDetailsData(null)
      const res = await reportService.getStaffYearlyPerformance({
        staff_id: detailsStaff.staff_id,
        year: detailsYear,
        shop_id: filters.shopId,
        category_id: filters.categoryId || undefined
      })
      if (requestId !== latestDetailsRef.current) return
      setDetailsData(res.data || null)
    } catch (e) {
      if (requestId !== latestDetailsRef.current) return
      console.error('Error fetching yearly details:', e)
      toast.error('Failed to load yearly details')
    } finally {
      if (requestId === latestDetailsRef.current) setDetailsLoading(false)
    }
  }

  const openDetails = (row) => {
    setDetailsYear(filters.startDate ? Number(filters.startDate.slice(0, 4)) : new Date().getFullYear())
    setDetailsStaff(row)
  }

  const closeDetails = () => {
    latestDetailsRef.current++
    setDetailsStaff(null)
    setDetailsData(null)
    setDetailsLoading(false)
  }

  const formatEuro = (value) =>
    `${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pts`

  const currentYear = new Date().getFullYear()
  const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - i)
  if (!yearOptions.includes(detailsYear)) yearOptions.push(detailsYear)
  yearOptions.sort((a, b) => b - a)

  const fetchShops = async () => {
    try {
      const res = await shopService.getAll()
      setShops(res.data || [])
    } catch (e) {
      console.error('Error fetching shops:', e)
    }
  }

  const fetchCategories = async () => {
    try {
      const res = await categoryService.getAll()
      // Filter for regular categories, not shops
      const catList = (res.data || []).filter(c => !c.is_shop)
      setCategories(catList)
    } catch (e) {
      console.error('Error fetching categories:', e)
    }
  }

  const fetchPerformance = async () => {
    const requestId = ++latestRequestRef.current
    try {
      setLoading(true)
      const params = {
        shop_id: filters.shopId,
        category_id: filters.categoryId || undefined,
        start_date: filters.startDate || undefined,
        end_date: filters.endDate || undefined
      }
      const res = await reportService.getStaffPerformance(params)
      if (requestId !== latestRequestRef.current) return
      setReportData(res.data || [])
    } catch (e) {
      if (requestId !== latestRequestRef.current) return
      console.error('Error fetching performance:', e)
      toast.error('Failed to load performance data')
    } finally {
      if (requestId === latestRequestRef.current) setLoading(false)
    }
  }

  const columns = [
    {
      name: '#',
      selector: (row, index) => index + 1,
      width: '60px',
      cell: (row, index) => (
        <div className="flex items-center justify-center w-8 h-8 rounded-full bg-slate-100 text-slate-600 font-bold text-xs">
          {index + 1}
        </div>
      )
    },
    {
      name: t('staff_name'),
      selector: row => row.staff_name,
      sortable: true,
      cell: row => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-indigo-600">
            <TrendingUp className="w-4 h-4" />
          </div>
          <span className="font-semibold text-slate-700">{row.staff_name}</span>
        </div>
      )
    },
    {
      name: t('completed_audits') || 'Completed Audits',
      selector: row => row.completed_audits,
      sortable: true,
      cell: row => (
        <div className="flex items-center gap-2">
          <div className="px-3 py-1 bg-green-100 text-green-700 rounded-full text-xs font-bold">
            {row.completed_audits}
          </div>
        </div>
      )
    },
    {
      name: t('points') || 'Points',
      selector: row => row.total_points,
      sortable: true,
      cell: row => (
        <div className="flex items-center gap-2 text-amber-600 font-bold">
          <Star className="w-4 h-4 fill-amber-500" />
          {row.total_points}
        </div>
      )
    },
    {
      name: t('bonus_earned') || 'Bonus Earned',
      selector: row => row.earned_bonus,
      sortable: true,
      cell: row => (
        <div className="px-3 py-1 bg-indigo-50 text-indigo-700 rounded-full text-xs font-bold ring-1 ring-inset ring-indigo-200">
          {Number(row.earned_bonus || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pts
        </div>
      )
    },
    {
        name: t('last_audit') || 'Last Audit',
        selector: row => row.last_audit_at,
        sortable: true,
        cell: row => row.last_audit_at ? new Date(row.last_audit_at).toLocaleDateString() : 'N/A'
    },
    {
      name: t('details') || 'Details',
      width: '120px',
      cell: row => (
        <button
          type="button"
          onClick={() => openDetails(row)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded-lg ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100 transition-colors"
        >
          <Eye className="w-3.5 h-3.5" />
          {t('details') || 'Details'}
        </button>
      )
    }
  ]

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center">
            <TrendingUp className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-slate-800">{t('staff_auditing_report') || 'Staff Auditing Report'}</h1>
            <p className="text-slate-500 mt-1">{t('staff_ranking_desc') || 'Ranking employees by their audit performance'}</p>
          </div>
        </div>
      </motion.div>

      {/* Filters */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              {t('shop')} <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <ShoppingBag className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                value={filters.shopId}
                onChange={(e) => setFilters(f => ({ ...f, shopId: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none appearance-none transition-all"
              >
                <option value="all">{t('all_shops') || 'All Shops'}</option>
                {shops.map(shop => (
                  <option key={shop.id} value={shop.id}>{shop.name}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 pointer-events-none" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              {t('category')}
            </label>
            <div className="relative">
              <FolderTree className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                value={filters.categoryId}
                onChange={(e) => setFilters(f => ({ ...f, categoryId: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none appearance-none transition-all"
              >
                <option value="">{t('all_categories') || 'All Categories'}</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 pointer-events-none" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              {t('start_date') || 'Start Date'}
            </label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters(f => ({ ...f, startDate: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              {t('end_date') || 'End Date'}
            </label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters(f => ({ ...f, endDate: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      {!filters.shopId ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-20 flex flex-col items-center justify-center text-center">
          <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mb-4">
            <ShoppingBag className="w-10 h-10 text-slate-300" />
          </div>
          <h3 className="text-xl font-bold text-slate-700 mb-2">{t('select_shop_to_begin') || 'Select a shop to view rankings'}</h3>
          <p className="text-slate-500 max-w-xs">{t('select_shop_desc') || 'Please choose a shop from the filter above to see the top performing staff members.'}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Top Performer Card */}
          {reportData.length > 0 && (
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }} 
              animate={{ scale: 1, opacity: 1 }}
              className="bg-gradient-to-br from-indigo-600 to-violet-700 rounded-2xl p-8 text-white relative overflow-hidden shadow-xl"
            >
              <div className="absolute top-0 right-0 p-8 opacity-10">
                <Award size={160} />
              </div>
              <div className="relative z-10">
                <div className="flex items-center gap-2 mb-4">
                  <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
                  <span className="text-sm font-bold uppercase tracking-widest text-indigo-100">Top Performer</span>
                </div>
                <h2 className="text-4xl font-black mb-2">{reportData[0].staff_name}</h2>
                <div className="flex items-center gap-6 mt-6">
                  <div>
                    <p className="text-indigo-200 text-xs font-bold uppercase tracking-wider mb-1">Total Audits</p>
                    <p className="text-2xl font-black">{reportData[0].completed_audits}</p>
                  </div>
                  <div className="w-px h-10 bg-white/20" />
                  <div>
                    <p className="text-indigo-200 text-xs font-bold uppercase tracking-wider mb-1">Total Points</p>
                    <p className="text-2xl font-black">{reportData[0].total_points}</p>
                  </div>
                  <div className="w-px h-10 bg-white/20" />
                  <div>
                    <p className="text-indigo-200 text-xs font-bold uppercase tracking-wider mb-1">{t('bonus_earned') || 'Bonus Earned'}</p>
                    <p className="text-2xl font-black">{Number(reportData[0].earned_bonus || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pts</p>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <CustomDataTable
              columns={columns}
              data={reportData}
              loading={loading}
              pagination
              highlightOnHover
            />
          </div>
        </div>
      )}

      <ModalPortal>
        <AnimatePresence>
          {detailsStaff && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
              onClick={closeDetails}
            >
              <motion.div
                initial={{ scale: 0.95 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.95 }}
                onClick={e => e.stopPropagation()}
                className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col"
              >
                <div className="flex items-start justify-between gap-4 p-6 border-b border-slate-200">
                  <div>
                    <h2 className="text-xl font-bold text-slate-800">{detailsStaff.staff_name}</h2>
                    <p className="text-sm text-slate-500 mt-1">{t('yearly_audit_summary')}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={detailsYear}
                      onChange={(e) => setDetailsYear(Number(e.target.value))}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                      aria-label={t('year')}
                    >
                      {yearOptions.map(y => (
                        <option key={y} value={y}>{y}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={closeDetails}
                      className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg"
                      aria-label={t('close') || 'Close'}
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto p-6">
                  {detailsLoading || !detailsData ? (
                    <div className="py-16 text-center text-slate-500">{t('loading') || 'Loading...'}</div>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                          <th className="py-2 pr-4">{t('month') || 'Month'}</th>
                          <th className="py-2 pr-4 text-right">{t('completed_audits') || 'Completed Audits'}</th>
                          <th className="py-2 pr-4 text-right">{t('points') || 'Points'}</th>
                          <th className="py-2 text-right">{t('bonus_earned') || 'Bonus Earned'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailsData.months.map(m => {
                          const empty = !m.completed_audits && !m.total_points && !m.earned_bonus
                          return (
                            <tr key={m.month} className={`border-b border-slate-100 ${empty ? 'text-slate-400' : 'text-slate-700'}`}>
                              <td className="py-2.5 pr-4 font-medium">
                                {new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long' })}
                              </td>
                              <td className="py-2.5 pr-4 text-right">{m.completed_audits}</td>
                              <td className="py-2.5 pr-4 text-right">{m.total_points}</td>
                              <td className={`py-2.5 text-right ${empty ? '' : 'font-semibold text-indigo-700'}`}>{formatEuro(m.earned_bonus)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="font-bold text-slate-800">
                          <td className="pt-3 pr-4">{t('year_total')} {detailsData.year}</td>
                          <td className="pt-3 pr-4 text-right">{detailsData.totals.completed_audits}</td>
                          <td className="pt-3 pr-4 text-right">{detailsData.totals.total_points}</td>
                          <td className="pt-3 text-right text-indigo-700">{formatEuro(detailsData.totals.earned_bonus)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </ModalPortal>
    </div>
  )
}

export default StaffAuditingReport
