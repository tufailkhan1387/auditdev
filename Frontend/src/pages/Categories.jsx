import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, AlertCircle, CheckCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { categoryService, shopService } from '../services/apiService'
import { getApiErrorMessage } from '../services/api'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import ModalPortal from '../components/ModalPortal'

const Categories = () => {
  const { t } = useI18n()
  const { canView, canCreate, canEdit, canDelete } = usePermissions()
  const [categories, setCategories] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState(null)
  const [formData, setFormData] = useState({
    name: '',
    weight: '',
    auditPoints: '',
    autoApproveAllStaff: false,
    isShop: false,
    shopIds: [],
    rateAllEmployees: false
  })
  const [shops, setShops] = useState([])
  const [totalWeight, setTotalWeight] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchCategories()
  }, [])

  useEffect(() => {
    if (isModalOpen) {
      shopService.getAll().then(res => setShops(Array.isArray(res?.data) ? res.data : [])).catch(() => setShops([]))
    }
  }, [isModalOpen])

  const fetchCategories = async () => {
    try {
      setLoading(true)
      const response = await categoryService.getAll()

      // Axios wraps the response in response.data
      const categories = response?.data || []

      if (Array.isArray(categories)) {
        setCategories(categories)
        calculateTotalWeight(categories)
      } else {
        console.error('Invalid response format:', response)
        setCategories([])
        toast.error('Invalid response from server')
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
      toast.error(getApiErrorMessage(error, 'Failed to fetch categories'))
      setCategories([])
    } finally {
      setLoading(false)
    }
  }

  const calculateTotalWeight = (cats) => {
    if (!Array.isArray(cats)) return
    // Only sum weights of categories (axes), not shops – so displayed total matches the visible list
    const total = cats
      .filter(cat => !(cat.is_shop === 1 || cat.is_shop === true))
      .reduce((sum, cat) => {
        const weight = parseFloat(cat.weight) || 0
        return sum + weight
      }, 0)
    setTotalWeight(total)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    const weight = parseFloat(formData.weight)
    const auditPoints = parseInt(formData.auditPoints)

    try {
      if (editingCategory) {
        console.log('API call payload (update):', {
          name: formData.name,
          weight: weight,
          audit_points: auditPoints,
          auto_approve_all_staff: formData.autoApproveAllStaff,
          is_shop: !!formData.isShop
        });
        await categoryService.update(editingCategory.id, {
          name: formData.name,
          weight: weight,
          audit_points: auditPoints,
          auto_approve_all_staff: formData.autoApproveAllStaff,
          is_shop: !!formData.isShop,
          rate_all_employees: !!formData.rateAllEmployees
        })
        toast.success(formData.isShop ? t('shop_updated') : t('category_updated'))
      } else {
        console.log('API call payload:', {
          name: formData.name,
          weight: weight,
          audit_points: auditPoints,
          auto_approve_all_staff: formData.autoApproveAllStaff,
          is_shop: !!formData.isShop
        });
        const res = await categoryService.create({
          name: formData.name,
          weight: weight,
          audit_points: auditPoints,
          auto_approve_all_staff: formData.autoApproveAllStaff,
          is_shop: !!formData.isShop,
          rate_all_employees: !!formData.rateAllEmployees
        })
        const createdId = res?.data?.id ?? res?.data?.insertId
        toast.success(
          (formData.isShop ? t('shop_created') : t('category_created')) +
          (createdId != null ? ` — ID: ${createdId} (use for task import)` : '')
        )
      }
      setIsModalOpen(false)
      setEditingCategory(null)
      setFormData({ name: '', weight: '', auditPoints: '', autoApproveAllStaff: false, isShop: false, shopIds: [], rateAllEmployees: false })
      // Refresh data immediately (total weight is derived from categories list, excluding shops)
      await fetchCategories()
    } catch (error) {
      console.error('Error saving category:', error)
      toast.error(error.response?.data?.error || 'Failed to save category')
    }
  }

  const handleEdit = (category) => {
    setEditingCategory(category)
    const rateAll = category.rate_all_employees === 1 || category.rate_all_employees === true || category.rateAllEmployees === true
    setFormData({
      name: category.name,
      weight: category.weight != null ? String(category.weight) : '',
      auditPoints: category.audit_points?.toString() || category.auditPoints?.toString() || '0',
      autoApproveAllStaff: !!category.auto_approve_all_staff,
      isShop: category.is_shop === 1 || category.is_shop === true,
      shopIds: [],
      rateAllEmployees: !!rateAll
    })
    setIsModalOpen(true)
  }

  const handleDelete = async (id) => {
    if (window.confirm(t('confirm_delete_category'))) {
      try {
        await categoryService.delete(id)
        toast.success(t('category_deleted'))
        await fetchCategories()
      } catch (error) {
        console.error('Error deleting category:', error)
        toast.error(t('failed_to_delete_category'))
      }
    }
  }

  const handleClose = () => {
    setIsModalOpen(false)
    setEditingCategory(null)
    setFormData({ name: '', weight: '', auditPoints: '', autoApproveAllStaff: false, isShop: false, shopIds: [], rateAllEmployees: false })
  }

  // Check if user has view permission
  if (!canView('categories')) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="text-red-500 text-lg mb-2">Access Denied</div>
          <div className="text-gray-400 text-sm">You don't have permission to view categories</div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="text-gray-500 text-lg mb-2">Loading categories...</div>
          <div className="text-gray-400 text-sm">Please wait while we fetch the data</div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">
            {t('categories')}
          </h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">{t('manage_categories')}</p>
        </div>
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => setIsModalOpen(true)}
          className="bg-primary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors text-sm sm:text-base w-full sm:w-auto"
        >
          <Plus className="w-5 h-5 flex-shrink-0" />
          <span>{t('add_category')}</span>
        </motion.button>
      </motion.div>


      {/* Weight Summary */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`p-4 rounded-xl ${totalWeight > 100
          ? 'bg-red-50 border-2 border-red-300'
          : totalWeight === 100
            ? 'bg-green-50 border-2 border-green-300'
            : 'bg-yellow-50 border-2 border-yellow-300'
          }`}
      >
        <div className="flex items-center space-x-3">
          {totalWeight > 100 ? (
            <AlertCircle className="w-6 h-6 text-red-600" />
          ) : totalWeight === 100 ? (
            <CheckCircle className="w-6 h-6 text-green-600" />
          ) : (
            <AlertCircle className="w-6 h-6 text-yellow-600" />
          )}
          <div>
            <p className="font-semibold text-gray-800">
              {t('total_weight_label_short')}: {totalWeight.toFixed(2)}%
            </p>
            <p className="text-sm text-gray-600">
              {totalWeight > 100
                ? t('weight_exceeds')
                : totalWeight === 100
                  ? t('weight_perfect')
                  : t('weight_remaining').replace('{remaining}', (100 - totalWeight).toFixed(2))}
            </p>
          </div>
        </div>
      </motion.div>

      {/* Regular Categories (Axes) Grid */}
      <div className="space-y-4">
        <h2 className="text-xl font-bold text-gray-700">{t('categories')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <AnimatePresence>
            {categories.filter(c => !(c.is_shop === 1 || c.is_shop === true)).map((category, index) => (
              <motion.div
                key={category.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ delay: index * 0.1 }}
                className="bg-white rounded-2xl shadow-lg p-6 hover:shadow-xl transition-shadow"
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-xl font-bold text-gray-800">{category.name}</h3>
                      <span className="text-xs text-gray-500 font-mono bg-gray-100 px-2 py-0.5 rounded" title={t('use_id_for_task_import') || 'Use this ID for task import'}>
                        ID: {category.id}
                      </span>
                    </div>
                    <div className="mt-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-gray-600">{t('weight')}:</span>
                        <span className="font-semibold text-primary-600">{category.weight}%</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-600">{t('audit_points')}:</span>
                        <span className="font-semibold text-purple-600">{category.audit_points || category.auditPoints || 0}</span>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2 mb-4">
                  <div
                    className="bg-primary-600 h-2 rounded-full transition-all"
                    style={{ width: `${category.weight}%` }}
                  />
                </div>
                {(canEdit('categories') || canDelete('categories')) && (
                  <div className="flex space-x-2">
                    {canEdit('categories') && (
                      <button
                        onClick={() => handleEdit(category)}
                        className="flex-1 bg-primary-50 text-primary-600 px-4 py-2 rounded-lg hover:bg-primary-100 transition-colors flex items-center justify-center space-x-2"
                      >
                        <Edit className="w-4 h-4" />
                        <span>{t('edit')}</span>
                      </button>
                    )}
                    {canDelete('categories') && (
                      <button
                        onClick={() => handleDelete(category.id)}
                        className="flex-1 bg-red-50 text-red-600 px-4 py-2 rounded-lg hover:bg-red-100 transition-colors flex items-center justify-center space-x-2"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{t('delete')}</span>
                      </button>
                    )}
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>

      {categories.length === 0 && !loading && (
        <div className="text-center py-12 text-gray-500 bg-white rounded-2xl">
          No categories found. Create your first category to get started.
        </div>
      )}

      {/* Modal */}
      <ModalPortal>
      <AnimatePresence>
        {isModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 flex items-center justify-center z-[1000]"
            onClick={handleClose}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-6 w-full max-w-md mx-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <h2 className="text-2xl font-bold text-gray-800 mb-6">
                {editingCategory
                  ? (!!formData.isShop ? (t('edit_shop') || 'Edit Shop') : t('edit_category'))
                  : (!!formData.isShop ? (t('add_shop') || 'Add Shop') : t('add_category'))}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {formData.isShop ? (t('shop_name') || 'Shop Name') : t('category_name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="Enter category name"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('weight')} (%)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="100"
                    step="0.1"
                    value={formData.weight}
                    onChange={(e) => setFormData({ ...formData, weight: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_weight_percentage') || 'Enter weight percentage'}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Current total: {totalWeight.toFixed(2)}% | Remaining: {(100 - totalWeight).toFixed(2)}%
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('audit_points')}
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={formData.auditPoints}
                    onChange={(e) => setFormData({ ...formData, auditPoints: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_audit_points') || 'Enter audit points'}
                  />
                </div>
                {/* Rate all employees: applies to all shops (all categories are for all shops) */}
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!formData.rateAllEmployees}
                      onChange={(e) => setFormData({ ...formData, rateAllEmployees: e.target.checked })}
                      className="w-4 h-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                    />
                    <span className="text-sm font-medium text-gray-700">
                      {t('rate_all_employees_under_category') || 'Rate all employees under this category'}
                    </span>
                  </label>
                  <p className="text-xs text-gray-500 mt-1 ml-6">
                    {t('rate_all_employees_help') || 'When auditing: completing a task will update the same task for all employees in the selected shop.'}
                  </p>
                </div>
                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                  >
                    {editingCategory ? t('update') : t('create')}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </ModalPortal>
    </div>
  )
}

export default Categories
