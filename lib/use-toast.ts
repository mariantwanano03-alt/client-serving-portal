/**
 * Shared toast hook — shows a dismissible toast with 5s auto-dismiss.
 * Usage: const { showToast } = useToast();
 *       showToast({ type: 'success', text: 'Message sent to client' });
 *
 * Visual style matches DocumentsTab's inline toast exactly.
 */

import { useState, useEffect } from 'react'

type Toast = {
  type: 'success' | 'error' | 'info'
  text: string
}

type ShowToast = (toast: Omit<Toast, 'type'>) => void // actually full Toast

export function useToast() {
  const [message, setMessage] = useState<{ type: Toast['type']; text: Toast['text'] } | null>(null)

  // Auto-dismiss after 5 seconds
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 5000)
    return () => clearTimeout(timer)
  }, [message])

  const showToast = (toast: Toast) => {
    setMessage(toast)
  }

  const resetToast = () => setMessage(null)

  return { message, showToast, resetToast }
}