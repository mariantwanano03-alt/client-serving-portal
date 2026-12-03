'use client'

import React, { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { messageFetch } from '@/lib/message-ui'

export type SendForReviewProps = {
  projectId: string
  documentId: string
  documentTitle: string
  documentType?: string | null
  outstanding?: string[]
  onSent?: () => void
}

type Person = { id: string; full_name: string | null; email: string | null; role: string | null }

// OPTIONAL, non-compulsory review request. Sends a message via the EXISTING
// messaging infrastructure (POST /api/messages → support_tickets). Does NOT
// change document status, does NOT block progress, does NOT create a new
// table. Reviewer can reply with comments + missing requirements in the same
// thread; owner can edit the SAME document and resend; history is preserved
// (append-only messages + existing document/version history).
export default function SendForReview(props: SendForReviewProps) {
  const { projectId, documentId, documentTitle, documentType, outstanding = [], onSent } = props
  const [people, setPeople] = useState<Person[]>([])
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function loadPeople() {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name, email, role, is_active')
        .neq('role', 'client')
        .neq('role', 'administrator')  // Administrator is excluded from reviewer selection
        .eq('is_active', true)
        .order('full_name', { ascending: true })
      if (!cancelled) setPeople((data || []) as Person[])
    }
    void loadPeople()
    return () => { cancelled = true }
  }, [])

  const nameOf = (p: Person) => p.full_name || p.email || 'Unnamed'
  const q = query.trim().toLowerCase()
  const filtered = people.filter((p) => nameOf(p).toLowerCase().includes(q))
  const selectedName = people.find((p) => p.id === selected)
    ? nameOf(people.find((p) => p.id === selected)!)
    : ''

  async function sendForReview() {
    void projectId // project context retained; review endpoint derives project from document
    setError('')
    if (!selected) { setError('Select a person to review.'); return }
    const person = people.find((p) => p.id === selected)
    const personName = person?.full_name || person?.email || 'selected reviewer'

    const outstandingBlock = outstanding.length
      ? `Outstanding requirements currently detected:\n- ${outstanding.join('\n- ')}`
      : ''
    const notes = [
      `Optional review requested from ${personName}.`,
      `Document: ${documentTitle}${documentType ? ` (${documentType})` : ''}`,
      note.trim() ? `Note from owner:\n${note.trim()}` : '',
      outstandingBlock,
    ].filter(Boolean).join('\n\n')

    setSending(true)
    try {
      await messageFetch(`/api/documents/${documentId}/send-for-review`, {
        method: 'POST',
        body: JSON.stringify({
          reviewer_user_id: selected,   // specific reviewer
          notes,                        // sender message + document + outstanding; stored in reviews.comment + message + audit
        }),
      })
      setSent(true)
      window.dispatchEvent(new CustomEvent('review-requests:changed'))
      onSent?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send for review.')
    } finally {
      setSending(false)
    }
  }

  return (
    <details
      data-testid="send-for-review"
      style={{ marginTop: 14, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface-alt)', padding: '10px 12px', fontSize: 13 }}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--heading)' }}>
        Send for review (optional)
        <span style={{ color: 'var(--muted)', fontWeight: 500, marginLeft: 8 }}>not compulsory · doesn&apos;t block</span>
      </summary>

      <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 600 }}>Choose a person to review</label>
        <label style={{ fontSize: 12, color: 'var(--muted)' }}>Reviewer</label>
        <div style={{ position: 'relative' }}>
          <input
            type="text"
            data-testid="reviewer-search"
            placeholder="Type a name…"
            value={query || (open ? '' : selectedName)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); setSelected('') }}
            onFocus={() => { setOpen(true); setQuery('') }}
            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
          />
          {open && (
            <div
              className="combobox-dropdown"
              style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface)', maxHeight: 260, overflowY: 'auto', zIndex: 100, fontSize: 13 }}
            >
              {filtered.length === 0 ? (
                <div style={{ padding: 12, color: 'var(--muted)', fontStyle: 'italic' }}>No matching users</div>
              ) : (
                filtered.map((p) => (
                  <div
                    key={p.id}
                    role="option"
                    aria-selected={selected === p.id}
                    data-testid="reviewer-option"
                    style={{ padding: '8px 12px', cursor: 'pointer', borderRadius: 4, margin: '2px 4px' }}
                    onClick={() => { setSelected(p.id); setQuery(''); setOpen(false) }}
                  >
                    {nameOf(p)}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
        <label style={{ fontSize: 12, fontWeight: 600 }}>Note (optional)</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="Anything the reviewer should focus on…"
          style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
        />
        {error && <div role="alert" style={{ color: 'var(--error-text)', fontSize: 12 }}>{error}</div>}
        {sent && <div data-testid="review-sent" style={{ color: 'var(--success-text)', fontSize: 12 }}>Review request sent. You can keep editing; nothing is blocked.</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" data-testid="send-message-button" onClick={sendForReview} disabled={sending || !selected} className="portal-btn-secondary" style={{ height: 34, fontSize: 12 }}>
            {sending ? 'Sending…' : 'Send message'}
          </button>
          <button type="button" data-testid="send-for-review-button" onClick={sendForReview} disabled={sending || !selected} className="portal-btn-primary" style={{ height: 34, fontSize: 12 }}>
            {sending ? 'Sending…' : 'Send for review'}
          </button>
        </div>
      </div>
    </details>
  )
}
