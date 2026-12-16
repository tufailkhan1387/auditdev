import { createPortal } from 'react-dom'

/**
 * ModalPortal - renders children directly into document.body,
 * escaping any CSS stacking contexts created by sidebars, headers,
 * or Framer Motion transforms. This guarantees modals always cover
 * the full viewport regardless of where they are rendered in the tree.
 */
const ModalPortal = ({ children }) => {
  return createPortal(children, document.body)
}

export default ModalPortal
