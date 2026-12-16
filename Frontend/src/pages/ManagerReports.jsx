import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { UserCog, Calendar, ShoppingBag, FolderTree, ClipboardList } from 'lucide-react'
import toast from 'react-hot-toast'
import { categoryService, reportService, shopService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'

const getCurrentMonth = () => {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

const ManagerReports = () => {
  const [loading, setLoading] = useState(false)
  const [summary, setSummary] = useState([])
  const [activity, setActivity] = useState([])
  const [shops, setShops] = useState([])
  const [categories, setCategories] = useState([])
  const [activeTab, setActiveTab] = useState('summary')
  const [filters, setFilters] = useState({
    month: getCurrentMonth(),
    startDate: '',
    endDate: '',
    shopId: '',
    categoryId: ''
  })

  useEffect(() => {
    const load = async () => {
      try {
        const [shopsRes, categoriesRes] = await Promise.all([
          shopService.getAll(),
          categoryService.getAll()
        ])
        setShops(Array.isArray(shopsRes?.data) ? shopsRes.data : [])
        const rows = Array.isArray(categoriesRes?.data) ? categoriesRes.data : []
        setCategories(rows.filter((c) => !(c.is_shop === 1 || c.is_shop === true)))
      } catch {
        setShops([])
        setCategories([])
      }
    }
    load()
  }, [])

  useEffect(() => {
    const run = async () => {
      try {
        setLoading(true)
        const hasRange =
          String(filters.startDate || '').trim() !== '' && String(filters.endDate || '').trim() !== ''
        const params = {
          ...(hasRange
            ? { start_date: filters.startDate, end_date: filters.endDate }
            : filters.month
              ? { month: filters.month }
              : {}),
          shop_id: filters.shopId || undefined,
          category_id: filters.categoryId || undefined
        }
        const res = await reportService.getManagerAudits(params)
        setSummary(Array.isArray(res?.data?.summary) ? res.data.summary : [])
        setActivity(Array.isArray(res?.data?.activity) ? res.data.activity : [])
      } catch (e) {
        console.error(e)
        toast.error(e?.response?.data?.error || 'Failed to load manager reports')
        setSummary([])
        setActivity([])
      } finally {
        setLoading(false)
      }
    }
    run()
  }, [filters.month, filters.startDate, filters.endDate, filters.shopId, filters.categoryId])

  const fmtDate = (v) => {
    if (!v) return '—'
    const d = v instanceof Date ? v : new Date(v)
    if (Number.isNaN(d.getTime())) return String(v)
    return d.toLocaleString()
  }

  return (
    <div className="space-y-6">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center justify-between"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center">
            <UserCog className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-slate-800">Manager Reports</h1>
            <p className="text-slate-500 mt-1 max-w-2xl">
              See which <strong>users</strong> performed audits (who completed audit actions). This is not a staff
              performance report.
            </p>
          </div>
        </div>
      </motion.div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-4">
        <p className="text-sm text-slate-600">
          <strong>Date range</strong> (start + end) takes priority over <strong>month</strong> when both dates are set.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Start date</label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters((p) => ({ ...p, startDate: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">End date</label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters((p) => ({ ...p, endDate: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setFilters((p) => ({ ...p, startDate: '', endDate: '' }))}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 mt-1"
            >
              Clear date range
            </button>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Month (if no range)</label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="month"
                value={filters.month}
                onChange={(e) => setFilters((p) => ({ ...p, month: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                disabled={Boolean(filters.startDate && filters.endDate)}
              />
            </div>
            <button
              type="button"
              onClick={() => setFilters((p) => ({ ...p, month: '' }))}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 mt-1"
            >
              All time (no month)
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Shop (optional)</label>
            <div className="relative">
              <ShoppingBag className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                value={filters.shopId}
                onChange={(e) => setFilters((p) => ({ ...p, shopId: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none appearance-none"
              >
                <option value="">All shops</option>
                {shops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Category (optional)</label>
            <div className="relative">
              <FolderTree className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                value={filters.categoryId}
                onChange={(e) => setFilters((p) => ({ ...p, categoryId: e.target.value }))}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none appearance-none"
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3 flex flex-wrap gap-2">
        {[
          { id: 'summary', label: 'By auditor (summary)', icon: UserCog },
          { id: 'activity', label: 'Audit activity (detail)', icon: ClipboardList }
        ].map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === t.id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          )
        })}
      </div>

      {activeTab === 'summary' && (
        <CustomDataTable
          loading={loading}
          data={summary}
          columns={[
            {
              name: 'Manager / user',
              selector: (row) => row.auditor_username,
              sortable: true,
              grow: 2
            },
            {
              name: 'Audits completed (actions)',
              selector: (row) => Number(row.audits_completed || 0),
              sortable: true
            },
            { name: 'Task points (sum)', selector: (row) => Number(row.total_points || 0), sortable: true },
            { name: 'Days active', selector: (row) => Number(row.days_active || 0), sortable: true },
            { name: 'Shops (distinct)', selector: (row) => Number(row.distinct_shops || 0), sortable: true },
            {
              name: 'Last activity',
              selector: (row) => row.last_activity_at,
              sortable: true,
              cell: (row) => <span className="text-slate-700 text-sm">{fmtDate(row.last_activity_at)}</span>
            }
          ]}
        />
      )}

      {activeTab === 'activity' && (
        <CustomDataTable
          loading={loading}
          data={activity}
          keyField="audit_id"
          columns={[
            {
              name: 'User (auditor)',
              selector: (row) => row.auditor_username,
              sortable: true
            },
            {
              name: 'Date',
              selector: (row) => row.audit_date,
              sortable: true,
              cell: (row) =>
                row.audit_date
                  ? new Date(`${String(row.audit_date).slice(0, 10)}T12:00:00`).toLocaleDateString()
                  : '—'
            },
            { name: 'Shop', selector: (row) => row.shop_name || '—', sortable: true },
            { name: 'Category', selector: (row) => row.category_name || '—', sortable: true },
            { name: 'Points', selector: (row) => Number(row.task_points || 0), sortable: true },
            {
              name: 'Task',
              selector: (row) => row.task_details,
              grow: 2,
              cell: (row) => <span className="text-slate-600 text-sm line-clamp-2">{row.task_details || '—'}</span>
            }
          ]}
        />
      )}

      {!loading && activeTab === 'summary' && summary.length === 0 && (
        <p className="text-sm text-slate-500 text-center py-4">No completed audits with a logged-in auditor in this range.</p>
      )}
    </div>
  )
}

export default ManagerReports
