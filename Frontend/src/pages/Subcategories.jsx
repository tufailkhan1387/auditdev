import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { subcategoryService, categoryService } from '../services/apiService'
import { getApiErrorMessage } from '../services/api'
import CustomDataTable from '../components/DataTable'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import ModalPortal from '../components/ModalPortal'

const Subcategories = () => {
  const { t } = useI18n()
  const { canView, canCreate, canEdit, canDelete } = usePermissions()
  const [subcategories, setSubcategories] = useState([])
  const [categories, setCategories] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingSubcategory, setEditingSubcategory] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [formData, setFormData] = useState({
    name: '',
    categoryId: ''
  })
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    try {
      setLoading(true)
      const [categoriesRes, subcategoriesRes] = await Promise.all([
        categoryService.getAll(),
        subcategoryService.getAll()
      ])

      if (categoriesRes.data) {
        setCategories(categoriesRes.data)
      }

      if (subcategoriesRes.data) {
        setSubcategories(subcategoriesRes.data)
      }
    } catch (error) {
      console.error('Error fetching data:', error)
      toast.error(getApiErrorMessage(error, t('failed_to_fetch_data')))
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    try {
      if (editingSubcategory) {
        await subcategoryService.update(editingSubcategory.id, {
          name: formData.name,
          category_id: parseInt(formData.categoryId)
        })
        toast.success(t('subcategory_updated'))
      } else {
        const res = await subcategoryService.create({
          name: formData.name,
          category_id: parseInt(formData.categoryId)
        })
        const createdId = res?.data?.id ?? res?.data?.insertId
        toast.success(
          t('subcategory_created') +
            (createdId != null ? ` — ID: ${createdId} (use for task import)` : '')
        )
      }
      await fetchData()
      setIsModalOpen(false)
      setEditingSubcategory(null)
      setFormData({ name: '', categoryId: '' })
    } catch (error) {
      console.error('Error saving subcategory:', error)
      toast.error(error.response?.data?.error || t('failed_to_save_subcategory'))
    }
  }

  const handleEdit = (subcategory) => {
    setEditingSubcategory(subcategory)
    setFormData({
      name: subcategory.name,
      categoryId: subcategory.category_id?.toString() || subcategory.categoryId?.toString() || ''
    })
    setIsModalOpen(true)
  }

  const handleDelete = async (id) => {
    if (window.confirm(t('confirm_delete_subcategory'))) {
      try {
        await subcategoryService.delete(id)
        toast.success(t('subcategory_deleted'))
        await fetchData()
      } catch (error) {
        console.error('Error deleting subcategory:', error)
        toast.error(t('failed_to_delete_subcategory'))
      }
    }
  }

  const filteredSubcategories = subcategories.filter(sub =>
    sub.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (sub.category_name || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading')} {t('subcategories').toLowerCase()}...</div>
      </div>
    )
  }

  return (
    <div>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">{t('subcategories')}</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">{t('manage_subcategories')}</p>
        </div>
        {canCreate('subcategories') && (
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setIsModalOpen(true)}
            className="bg-primary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors text-sm sm:text-base w-full sm:w-auto"
          >
            <Plus className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
            <span className="whitespace-nowrap">{t('add_subcategory')}</span>
          </motion.button>
        )}
      </motion.div>


      {/* Subcategories Table */}
      <CustomDataTable
        columns={[
          {
            name: t('id_label'),
            selector: (row) => row.id,
            sortable: true,
            width: '80px',
            cell: (row) => (
              <span className="text-sm font-mono text-gray-700 bg-gray-100 px-2 py-0.5 rounded" title={t('use_id_for_task_import') || 'Use this ID for task import'}>
                {row.id}
              </span>
            )
          },
          {
            name: t('name'),
            selector: (row) => row.name || '',
            sortable: true,
            minWidth: '150px',
            cell: (row) => <span className="text-sm font-medium text-gray-800">{row.name}</span>
          },
          {
            name: t('category'),
            selector: (row) => row.category_name || t('unknown'),
            sortable: true,
            minWidth: '150px',
            cell: (row) => (
              <span className="px-3 py-1 bg-primary-100 text-primary-700 rounded-full text-xs font-medium">
                {row.category_name || t('unknown')}
              </span>
            )
          },

          {
            name: t('actions'),
            width: '120px',
            cell: (row) => (
              (canEdit('subcategories') || canDelete('subcategories')) ? (
                <div className="flex items-center justify-end space-x-2">
                  {canEdit('subcategories') && (
                    <button
                      onClick={() => handleEdit(row)}
                      className="p-2 text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                      title={t('edit')}
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  )}
                  {canDelete('subcategories') && (
                    <button
                      onClick={() => handleDelete(row.id)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      title={t('delete')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-gray-400 text-sm">{t('no_actions')}</span>
              )
            ),
            ignoreRowClick: true,
            allowOverflow: true,
            button: true
          }
        ]}
        data={filteredSubcategories}
        loading={loading}
        pagination
        paginationPerPage={10}
        paginationRowsPerPageOptions={[10, 20, 50, 100]}
        subHeader
        subHeaderComponent={
          <input
            type="text"
            placeholder="Search subcategories..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full lg:w-80 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
          />
        }
      />

      {/* Modal */}
      <ModalPortal>
      <AnimatePresence>
        {isModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => {
              setIsModalOpen(false)
              setEditingSubcategory(null)
              setFormData({ name: '', categoryId: '' })
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-6 w-full max-w-md mx-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <h2 className="text-2xl font-bold text-gray-800 mb-6">
                {editingSubcategory ? t('edit_subcategory') : t('add_subcategory')}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('category')}
                  </label>
                  <select
                    required
                    value={formData.categoryId}
                    onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    <option value="">{t('select_category')}</option>
                    {categories.filter(cat => !(cat.is_shop === 1 || cat.is_shop === true)).map(cat => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name} {cat.is_shop ? `(${t('shop')})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('subcategory_name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_subcategory_name')}
                  />
                </div>
                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false)
                      setEditingSubcategory(null)
                      setFormData({ name: '', categoryId: '' })
                    }}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                  >
                    {editingSubcategory ? t('update') : t('create')}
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

export default Subcategories
