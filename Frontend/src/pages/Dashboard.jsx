import { useState, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useI18n } from '../i18n.jsx'
import {
  Users,
  ClipboardList,
  TrendingUp,
  Award,
  Building2,
  FileCheck
} from 'lucide-react'
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer
} from 'recharts'
import { dashboardService } from '../services/apiService'
import { getApiErrorMessage } from '../services/api'
import toast from 'react-hot-toast'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import EmptyState from '../components/ui/EmptyState'

const Dashboard = () => {
  const { t } = useI18n()
  const location = useLocation()
  const [stats, setStats] = useState({
    totalStaff: 0,
    totalTasks: 0,
    completedAudits: 0,
    totalBranches: 0,
    totalPoints: 0,
    auditPointsThisMonth: 0
  })
  const [monthlyData, setMonthlyData] = useState([])
  const [categoryData, setCategoryData] = useState([])
  const [branchPerformance, setBranchPerformance] = useState([])
  const [loading, setLoading] = useState(true)

  // Refetch when navigating to dashboard so stats (e.g. staff count) stay up to date after creating/editing staff
  useEffect(() => {
    if (location.pathname === '/dashboard') {
      fetchDashboardData()
    }
  }, [location.pathname])

  const statCards = [
    { icon: Users, label: t('total_staff'), value: stats.totalStaff, color: 'bg-blue-500' },
    { icon: ClipboardList, label: t('total_tasks'), value: stats.totalTasks, color: 'bg-purple-500' },
    { icon: FileCheck, label: t('completed_audits'), value: stats.completedAudits, color: 'bg-green-500' },
    { icon: Building2, label: t('branches'), value: stats.totalBranches, color: 'bg-orange-500' },
    { icon: TrendingUp, label: t('total_points'), value: stats.totalPoints, color: 'bg-pink-500' },
    { icon: Award, label: t('audit_points_this_month'), value: `${Number(stats.auditPointsThisMonth).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${t('points_short')}`, color: 'bg-indigo-500' }
  ]

  const fetchDashboardData = async () => {
    try {
      setLoading(true)
      
      // Fetch stats
      const statsResponse = await dashboardService.getStats()
      if (statsResponse.data) {
        setStats({
          totalStaff: statsResponse.data.total_staff || 0,
          totalTasks: statsResponse.data.total_tasks || 0,
          completedAudits: statsResponse.data.completed_audits || 0,
          totalBranches: statsResponse.data.total_branches || 0,
          totalPoints: statsResponse.data.total_points || 0,
          auditPointsThisMonth: statsResponse.data.audit_points_this_month || 0
        })
      }

      // Fetch monthly performance
      const monthlyResponse = await dashboardService.getMonthlyPerformance()
      if (monthlyResponse.data) {
        const formatted = monthlyResponse.data.map(item => ({
          name: item.month ? item.month.substring(5) : '',
          audits: item.audits || 0,
          points: item.points || 0
        }))
        setMonthlyData(formatted)
      }

      // Fetch category distribution
      const categoryResponse = await dashboardService.getCategoryDistribution()
      if (categoryResponse.data) {
        const colors = ['#0ea5e9', '#a855f7', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6']
        const formatted = categoryResponse.data.map((item, index) => ({
          name: item.name || t('unknown'),
          value: item.value || 0,
          color: colors[index % colors.length]
        }))
        setCategoryData(formatted)
      }

      // Fetch branch performance
      const branchResponse = await dashboardService.getBranchPerformance()
      if (branchResponse.data) {
        const formatted = branchResponse.data.map(item => ({
          name: item.name || t('unknown'),
          performance: item.performance || 0
        }))
        setBranchPerformance(formatted)
      }
    } catch (error) {
      console.error('Error fetching dashboard data:', error)
      toast.error(getApiErrorMessage(error, 'Failed to load dashboard'))
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading_dashboard')}</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('dashboard')}
        description={t('dashboard_welcome')}
      />

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {statCards.map((stat, index) => {
          const Icon = stat.icon
          return (
            <Card key={stat.label} hover delay={index * 0.05} className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-gray-600 text-sm font-medium">{stat.label}</p>
                  <p className="text-3xl font-bold text-gray-800 mt-2">{stat.value.toLocaleString()}</p>
                </div>
                <div className={`${stat.color} p-4 rounded-xl`}>
                  <Icon className="w-8 h-8 text-white" />
                </div>
              </div>
            </Card>
          )
        })}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {monthlyData.length > 0 && (
          <Card className="p-6">
            <h2 className="text-lg font-semibold text-slate-800 mb-4">{t('monthly_performance')}</h2>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="audits" stroke="#0ea5e9" strokeWidth={2} name={t('auditing')} />
                <Line type="monotone" dataKey="points" stroke="#a855f7" strokeWidth={2} name={t('points')} />
              </LineChart>
            </ResponsiveContainer>
          </Card>
        )}

        {categoryData.length > 0 && (
          <Card className="p-6" delay={0.1}>
            <h2 className="text-lg font-semibold text-slate-800 mb-4">{t('category_distribution')}</h2>
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={categoryData}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                  outerRadius={100}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {categoryData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </Card>
        )}
      </div>

      {branchPerformance.length > 0 && (
        <Card className="p-6" delay={0.15}>
          <h2 className="text-lg font-semibold text-slate-800 mb-4">{t('branch_performance')}</h2>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={branchPerformance}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" />
              <YAxis />
              <Tooltip />
              <Legend />
              <Bar dataKey="performance" fill="#0ea5e9" radius={[8, 8, 0, 0]} name={t('performance_label')} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      )}

      {monthlyData.length === 0 && categoryData.length === 0 && branchPerformance.length === 0 && (
        <EmptyState message={t('no_data_available')} />
      )}
    </div>
  )
}

export default Dashboard
