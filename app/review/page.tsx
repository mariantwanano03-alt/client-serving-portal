'use client'

import React, { useCallback, useEffect, useState } from 'react'
import PortalShell from '@/components/PortalShell'
import { supabase } from '@/lib/supabase'
import ReviewChecklist from '@/components/ReviewChecklist'

type ReviewItem = {
  id: string
  document_id: string | null
  document_title: string
  document_type: string | null
  document_status: string | null
  revision_id: string
  revision_no: number | null
  revision_status: string | null
  revision_content: string
  sender_user_id: string | null
  sender_name: string
  reviewer_id: string | null
  outcome: string
  comment: string | null
  review_date: string | null
}

function ReviewCard({ item, onChanged }: { item: ReviewItem; onChanged: () => void }) {
  const [content, setContent] = useState(item.revision_content || '')
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const [reviewOutstanding, setReviewOutstanding] = useState<string[]>([])

  async function authFetch(url: string, options: RequestInit = {}) {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) throw new Error('Not authenticated.')
    const response = await fetch(url, {
      ...options,
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
    return result
  }

  async function saveEdit() {
    if (!item.document_id) return
    setSaving(true); setNote('')
    try {
      await authFetch(`/api/documents/${item.document_id}`, { method: 'PATCH', body: JSON.stringify({ content }) })
      setNote('Changes saved.')
      window.dispatchEvent(new CustomEvent('review-requests:changed'))
      onChanged()
    } catch (err: unknown) { setNote(err instanceof Error ? err.message : 'Could not save changes.') } finally { setSaving(false) }
  }

  async function sendBack() {
    if (!item.document_id) return
    setSaving(true); setNote('')
    try {
      const result = await authFetch(`/api/documents/${item.document_id}/review-return`, { method: 'POST', body: JSON.stringify({ comment, revision_id: item.revision_id }) })
      setNote(result.message || 'Returned for changes.')
      window.dispatchEvent(new CustomEvent('review-requests:changed'))
      onChanged()
    } catch (err: unknown) { setNote(err instanceof Error ? err.message : 'Could not send back.') } finally { setSaving(false) }
  }

  return (
    <article key={item.id} data-testid="review-row" style={{ border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
        <div>
          <h2 data-testid="review-document-title" style={{ margin: 0, fontSize: 16, color: 'var(--heading)' }}>{item.document_title}</h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
            {item.document_type || '—'}{item.document_status ? ` · ${item.document_status}` : ''}{item.revision_no ? ` · revision v${item.revision_no}` : ''}{` · from ${item.sender_name}`}
          </p>
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'right' }}>
          <div data-testid="review-for-me">Sent to you</div>
          <div>{item.review_date ? new Date(item.review_date).toLocaleString() : '—'}</div>
        </div>
      </div>

      {item.comment && (
        <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>
          <strong>Note from sender:</strong> {item.comment}
        </p>
      )}

      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Edit document</label>
      <textarea
        data-testid="review-edit-content"
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={14}
        style={{ width: '100%', padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface-alt)', color: 'var(--text)', fontSize: 12, lineHeight: 1.5, resize: 'vertical', marginBottom: 10 }}
      />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 12 }}>
        <button type="button" data-testid="review-save-edit" onClick={saveEdit} disabled={saving} className="portal-btn-primary" style={{ fontSize: 12, padding: '6px 10px' }}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>

      <ReviewChecklist
        type={item.document_type}
        title={item.document_title}
        content={content}
        projectName={null}
        clientName={null}
        onChange={(_checks, outstanding) => setReviewOutstanding(outstanding)}
      />

      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Comment</label>
      <textarea
        data-testid="review-comment"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        rows={3}
        placeholder="What needs correcting? What changed?"
        style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, resize: 'vertical', marginBottom: 10 }}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" data-testid="review-send-back" onClick={sendBack} disabled={saving} className="portal-btn-secondary" style={{ fontSize: 12, padding: '6px 10px' }}>
          {saving ? 'Sending…' : 'Send back'}
        </button>
      </div>
      {note && <div data-testid="review-action-message" style={{ marginTop: 10, fontSize: 12, color: 'var(--muted)' }}>{note}</div>}
    </article>
  )
}

// Review tab: documents sent for review TO you. This does NOT grant project
// access and does NOT show the whole project; only the sent document/revision.
export default function ReviewPage() {
  const [items, setItems] = useState<ReviewItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [userFilter, setUserFilter] = useState('all')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.access_token) throw new Error('Not authenticated.')
      const response = await fetch('/api/reviews', {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
      setItems(Array.isArray(result.data) ? result.data : [])
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load reviews.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timeout = window.setTimeout(() => { void load() }, 0)
    const onChanged = () => { void load() }
    window.addEventListener('review-requests:changed', onChanged)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('review-requests:changed', onChanged)
    }
  }, [load])

  const userOptions = Array.from(
    new Map(
      items.map((item) => {
        const value = item.sender_user_id || item.sender_name
        return [value, item.sender_name] as const
      })
    ),
    ([value, label]) => ({ value, label })
  ).sort((a, b) => a.label.localeCompare(b.label))

  const filteredItems = userFilter === 'all'
    ? items
    : items.filter((item) => (item.sender_user_id || item.sender_name) === userFilter)

  return (
    <PortalShell title="Review" breadcrumb="WORKSPACE / REVIEW">
      <div style={{ maxWidth: 1000, margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, color: 'var(--heading)' }}>Review</h1>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--muted)' }}>
              Documents sent for review to you. You can see the sent document only; you are not given access to the whole project.
            </p>
          </div>
          <button type="button" onClick={() => { void load() }} className="portal-btn-secondary" style={{ fontSize: 12, padding: '6px 10px' }}>
            Refresh
          </button>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
          Filter by user
          <select
            aria-label="Filter review by user"
            data-testid="review-user-filter"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            style={{ height: 34, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12 }}
          >
            <option value="all">All users</option>
            {userOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>

        {error && (
          <div data-testid="review-error" style={{ padding: 10, borderRadius: 8, background: 'var(--error-bg)', border: '1px solid var(--error-border)', color: 'var(--error-text)', fontSize: 13 }}>
            {error}
          </div>
        )}

        {loading && items.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--muted)' }}>Loading reviews…</p>
        ) : filteredItems.length === 0 ? (
          <div data-testid="review-empty" style={{ color: 'var(--muted-light)', fontSize: 13, paddingTop: 8 }}>
            No documents sent for review for this user.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filteredItems.map((item) => (
              <ReviewCard key={item.id} item={item} onChanged={() => { void load() }} />
            ))}
          </div>
        )}
      </div>
    </PortalShell>
  )
}
