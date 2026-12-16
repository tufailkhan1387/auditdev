import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, Store } from 'lucide-react'
import toast from 'react-hot-toast'
import { shopService } from '../services/apiService'
import { getApiErrorMessage } from '../services/api'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import ModalPortal from '../components/ModalPortal'

const Shops = () => {
  const { t } = useI18n()
  const { canView, canCreate, canEdit, canDelete } = usePermissions()
  const [shops, setShops] = useState([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [name, setName] = useState('')

  useEffect(() => {
    fetchShops()
  }, [])

  const fetchShops = async () => {
    try {
      setLoading(true)
      const res = await shopService.getAll()
      setShops(Array.isArray(res?.data) ? res.data : [])
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Failed to fetch shops'))
      setShops([])
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const trimmed = (name || '').trim()
    if (!trimmed) {
      toast.error(t('shop_name') || 'Shop name is required')
      return
    }
    try {
      if (editing) {
        await shopService.update(editing.id, { name: trimmed })
        toast.success(t('shop_updated') || 'Shop updated')
      } else {
        await shopService.create({ name: trimmed })
        toast.success(t('shop_created') || 'Shop created')
      }
      setModalOpen(false)
      setEditing(null)
      setName('')
      await fetchShops()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to save shop')
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm(t('confirm_delete') + ' ' + (t('shop') || 'shop') + '?')) return
    try {
      await shopService.delete(id)
      toast.success(t('shop_deleted') || 'Shop deleted')
      await fetchShops()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to delete shop')
    }
  }

  if (!canView('categories')) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-slate-600">You don&apos;t have permission to view shops.</p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-slate-500">{t('loading')}...</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shops')}
        description={t('shops_description') || 'Create and manage shops. Then assign team members and link categories to shops.'}
        actions={
          canCreate('categories') && (
            <button
              type="button"
              onClick={() => { setEditing(null); setName(''); setModalOpen(true) }}
              className="btn-primary"
            >
              <Plus className="w-5 h-5" />
              {t('add_shop')}
            </button>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <AnimatePresence>
          {shops.map((shop, i) => (
            <Card key={shop.id} hover delay={i * 0.05} className="p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-indigo-100 flex items-center justify-center">
                    <Store className="w-6 h-6 text-indigo-600" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-800">{shop.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">ID: {shop.id}</p>
                  </div>
                </div>
                {(canEdit('categories') || canDelete('categories')) && (
                  <div className="flex gap-1">
                    {canEdit('categories') && (
                      <button
                        type="button"
                        onClick={() => { setEditing(shop); setName(shop.name); setModalOpen(true) }}
                        className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
                        title={t('edit')}
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                    )}
                    {canDelete('categories') && (
                      <button
                        type="button"
                        onClick={() => handleDelete(shop.id)}
                        className="p-2 text-red-500 hover:bg-red-50 rounded-lg"
                        title={t('delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </AnimatePresence>
      </div>

      {shops.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 p-12 text-center text-slate-500">
          <Store className="w-12 h-12 mx-auto mb-3 text-slate-300" />
          <p>{t('no_shops') || 'No shops yet.'}</p>
          {canCreate('categories') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="mt-3 btn-primary"
            >
              {t('add_shop')}
            </button>
          )}
        </div>
      )}

      <ModalPortal>
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            onClick={() => setModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.95 }}
              onClick={e => e.stopPropagation()}
              className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6"
            >
              <h2 className="text-xl font-semibold text-slate-800 mb-4">
                {editing ? (t('edit_shop') || 'Edit Shop') : (t('add_shop') || 'Add Shop')}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('shop_name') || 'Shop name'}</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full px-4 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    placeholder={t('enter_name') || 'Enter name'}
                    required
                  />
                </div>
                <div className="flex gap-2 pt-2">
                  <button type="button" onClick={() => { setModalOpen(false); setEditing(null); setName('') }} className="btn-secondary flex-1">
                    {t('cancel')}
                  </button>
                  <button type="submit" className="btn-primary flex-1">{editing ? t('update') : t('create')}</button>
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

export default Shops
