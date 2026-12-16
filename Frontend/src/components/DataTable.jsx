import DataTable from 'react-data-table-component'
import { motion } from 'framer-motion'
import { StyleSheetManager } from 'styled-components'
import { useI18n } from '../i18n.jsx'


// These props are used by react-data-table-component but trigger warnings when forwarded to DOM
const suppressedProps = ['align', 'minWidth', 'allowOverflow', 'button', 'ignoreRowClick']

const sanitizeColumns = (cols) =>
  (cols || []).map(({ ...col }) => {
    // Specifically handle props that might be strings/booleans causing warnings
    return col
  })

const CustomDataTable = ({
  columns,
  data,
  loading = false,
  pagination = true,
  paginationPerPage = 10,
  paginationRowsPerPageOptions = [10, 20, 50, 100],
  paginationComponentOptions = {},
  highlightOnHover = true,
  striped = true,
  pointerOnHover = false,
  customStyles = {},
  ...props
}) => {
  const { t } = useI18n()
  const { align, ...restProps } = props

  const mergedPaginationOptions = {
    selectAllRowsItem: true,
    selectAllRowsItemText: t('all') || 'All',
    ...paginationComponentOptions
  }
  const defaultCustomStyles = {
    headRow: {
      style: {
        backgroundColor: '#4F46E5',
        color: '#ffffff',
        fontWeight: '600',
        fontSize: '14px',
        minHeight: '56px',
        width: '100%',
      },
    },
    headCells: {
      style: {
        paddingLeft: '12px',
        paddingRight: '12px',
        fontSize: '14px',
        fontWeight: '600',
      },
    },
    cells: {
      style: {
        paddingLeft: '12px',
        paddingRight: '12px',
        fontSize: '14px',
      },
    },
    rows: {
      style: {
        minHeight: '56px',
        width: '100%',
        '&:hover': {
          backgroundColor: '#F9FAFB',
        },
      },
      stripedStyle: {
        backgroundColor: '#FAFAFA',
      },
    },
    pagination: {
      style: {
        borderTop: '1px solid #E5E7EB',
        paddingTop: '16px',
        paddingBottom: '16px',
      },
    },
    subHeader: {
      style: {
        paddingLeft: '16px',
        paddingRight: '16px',
        paddingTop: '16px',
        paddingBottom: '8px',
      },
    },
    ...customStyles,
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white rounded-2xl shadow-lg overflow-hidden"
    >
      <div className="table-responsive">

      <StyleSheetManager shouldForwardProp={(prop) => !suppressedProps.includes(prop)}>
      <DataTable
        columns={sanitizeColumns(columns)}
        data={data}
        progressPending={loading}
        pagination={pagination}
        paginationPerPage={paginationPerPage}
        paginationRowsPerPageOptions={paginationRowsPerPageOptions}
        paginationComponentOptions={mergedPaginationOptions}

        highlightOnHover={highlightOnHover}
        striped={striped}
        pointerOnHover={pointerOnHover}
        customStyles={defaultCustomStyles}
        noDataComponent={
          <div className="text-center py-12 text-gray-500">
            No data available
          </div>
        }
        progressComponent={
          <div className="text-center py-12 text-gray-500">
            Loading...
          </div>
        }
        {...restProps}
      />
      </StyleSheetManager>
      </div>
    </motion.div>

  )
}

export default CustomDataTable
