'use client'

import React, { useState, useCallback, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { usePortal } from '@/components/PortalShell'
import { useToast } from '@/lib/use-toast'
import ReviewChecklist from '@/components/ReviewChecklist'
import SendForReview from '@/components/SendForReview'
import { outstandingRequirements, type ReviewCheck } from '@/lib/document-review-checklist'
import {
  GENERATION_CONFIG,
  GENERATION_TYPES,
  defaultGenerationFields,
  isAiGenerationType,
  normalizeGenerationType,
  validateGenerationFields,
  type GenerationField,
  type GenerationFields,
  type GenerationType,
  type GenerationMode,
  type LineItem,
  type Milestone,
} from '@/lib/document-generation'

type DocumentRecord = {
  id: string
  title: string
  type: string | null
  status: string
  created_at?: string | null
}

type DocumentDetail = DocumentRecord & {
  project_id: string
  current_revision_id: string | null
  content: string
  revision_no: number | null
  revision_status: string | null
  source: string | null
  uploaded_file_name: string | null
  uploaded_mime_type: string | null
  created_by_name: string
  last_edited_by_name: string
  last_edited_at: string | null
  approved_by_name: string | null
  approved_at: string | null
  rejection_reason: string | null
  review_decision: string | null
  review_comment: string | null
  reviewed_at: string | null
  can_approve?: boolean
  project: { name: string; project_reference: string; client_id: string | null; clients?: { name: string } | null } | null
}

type DocumentsTabProps = {
  projectId: string
  readOnly?: boolean
}

const UPLOAD_TYPES = [
  'Requirements', 'Quotation', 'Proposal', 'Timeline', 'SLA',
  'Purchase Order', 'Invoice', 'PRD', 'SRS', 'Handover', 'Other',
]

function asLineItems(value: unknown): LineItem[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row))
    .map((row) => ({
      description: typeof row.description === 'string' ? row.description : '',
      quantity: typeof row.quantity === 'number' || typeof row.quantity === 'string' ? row.quantity : '',
      unit_price: typeof row.unit_price === 'number' || typeof row.unit_price === 'string' ? row.unit_price : '',
    }))
}

function asMilestones(value: unknown): Milestone[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row))
    .map((row) => ({
      name: typeof row.name === 'string' ? row.name : '',
      duration: typeof row.duration === 'string' ? row.duration : '',
      date: typeof row.date === 'string' ? row.date : '',
    }))
}

type DynamicFieldProps = {
  field: GenerationField
  value: unknown
  onChange: (value: unknown) => void
  compactStyle: React.CSSProperties
}

function DynamicField({ field, value, onChange, compactStyle }: DynamicFieldProps) {
  const inputStyle: React.CSSProperties = {
    ...compactStyle,
    height: 38,
    padding: '0 10px',
  }

  if (field.kind === 'line_items') {
    const rows = asLineItems(value)
    const update = (index: number, key: keyof LineItem, next: string) => {
      const updated = rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: next } : row)
      onChange(updated)
    }
    return (
      <div style={{ marginBottom: 14 }}>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{field.label}</label>
        {rows.length === 0 && <p style={{ fontSize: 12, color: 'var(--muted)' }}>No line items added yet.</p>}
        {rows.map((row, index) => (
          <div key={index} style={{ display: 'grid', gridTemplateColumns: '2fr 0.7fr 0.9fr auto', gap: 6, marginBottom: 6 }}>
            <input
              aria-label={`${field.label} description ${index + 1}`}
              data-testid={`generation-${field.key}-description-${index}`}
              placeholder="Description"
              value={row.description}
              onChange={(event) => update(index, 'description', event.target.value)}
              style={inputStyle}
            />
            <input
              aria-label={`${field.label} quantity ${index + 1}`}
              data-testid={`generation-${field.key}-quantity-${index}`}
              type="number"
              min="0"
              step="0.01"
              placeholder="Qty"
              value={row.quantity}
              onChange={(event) => update(index, 'quantity', event.target.value)}
              style={inputStyle}
            />
            <input
              aria-label={`${field.label} unit price ${index + 1}`}
              data-testid={`generation-${field.key}-price-${index}`}
              type="number"
              min="0"
              step="0.01"
              placeholder="Unit price"
              value={row.unit_price}
              onChange={(event) => update(index, 'unit_price', event.target.value)}
              style={inputStyle}
            />
            <button
              type="button"
              aria-label={`Remove line item ${index + 1}`}
              onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}
              className="portal-btn-secondary"
              style={{ ...compactStyle, height: 38 }}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          data-testid={`generation-${field.key}-add`}
          onClick={() => onChange([...rows, { description: '', quantity: 1, unit_price: '' }])}
          className="portal-btn-secondary"
          style={compactStyle}
        >
          Add line item
        </button>
        {field.help && <p style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0 0' }}>{field.help}</p>}
      </div>
    )
  }

  if (field.kind === 'milestones') {
    const rows = asMilestones(value)
    const update = (index: number, key: keyof Milestone, next: string) => {
      const updated = rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: next } : row)
      onChange(updated)
    }
    return (
      <div style={{ marginBottom: 14 }}>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{field.label}</label>
        {rows.length === 0 && <p style={{ fontSize: 12, color: 'var(--muted)' }}>No milestones added yet.</p>}
        {rows.map((row, index) => (
          <div key={index} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr auto', gap: 6, marginBottom: 6 }}>
            <input
              aria-label={`Milestone name ${index + 1}`}
              data-testid={`generation-milestone-name-${index}`}
              placeholder="Milestone"
              value={row.name}
              onChange={(event) => update(index, 'name', event.target.value)}
              style={inputStyle}
            />
            <input
              aria-label={`Milestone duration ${index + 1}`}
              data-testid={`generation-milestone-duration-${index}`}
              placeholder="Duration"
              value={row.duration}
              onChange={(event) => update(index, 'duration', event.target.value)}
              style={inputStyle}
            />
            <input
              aria-label={`Milestone date ${index + 1}`}
              data-testid={`generation-milestone-date-${index}`}
              type="date"
              value={row.date}
              onChange={(event) => update(index, 'date', event.target.value)}
              style={inputStyle}
            />
            <button
              type="button"
              aria-label={`Remove milestone ${index + 1}`}
              onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}
              className="portal-btn-secondary"
              style={{ ...compactStyle, height: 38 }}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          data-testid="generation-milestones-add"
          onClick={() => onChange([...rows, { name: '', duration: '', date: '' }])}
          className="portal-btn-secondary"
          style={compactStyle}
        >
          Add milestone
        </button>
        {field.help && <p style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0 0' }}>{field.help}</p>}
      </div>
    )
  }

  if (field.kind === 'textarea') {
    return (
      <div style={{ marginBottom: 14 }}>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
          {field.label}{field.required ? ' *' : ''}
        </label>
        <textarea
          aria-label={field.label}
          data-testid={`generation-field-${field.key}`}
          rows={3}
          placeholder={field.placeholder}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          style={{ ...compactStyle, height: 'auto', padding: 10, lineHeight: 1.45, resize: 'vertical' }}
        />
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
        {field.label}{field.required ? ' *' : ''}
      </label>
      <input
        aria-label={field.label}
        data-testid={`generation-field-${field.key}`}
        type={field.kind === 'date' ? 'date' : field.kind === 'number' ? 'number' : 'text'}
        min={field.kind === 'number' ? field.min : undefined}
        step={field.kind === 'number' ? '0.01' : undefined}
        placeholder={field.placeholder}
        value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
        onChange={(event) => onChange(event.target.value)}
        style={inputStyle}
      />
      {field.help && <p style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0 0' }}>{field.help}</p>}
    </div>
  )
}

function statusLabel(status: string) {
  switch (status) {
    case 'draft': return 'Draft'
    case 'pending_review': return 'Review'
    case 'approved': return 'Approved'
    case 'rejected':
    case 'declined': return 'Rejected'
    case 'sent_to_client':
    case 'shared': return 'Shared'
    default: return status.replace(/_/g, ' ')
  }
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

export default function DocumentsTab({ projectId, readOnly = false }: DocumentsTabProps) {
  const { role } = usePortal()
  const isSenior = role === 'senior_dev_pm'
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [generating, setGenerating] = useState(false)
  const { message, showToast } = useToast()

  const [generateStep, setGenerateStep] = useState<'type' | 'method' | 'form' | 'instruction' | null>(null)
  const [selectedType, setSelectedType] = useState<GenerationType | null>(null)
  const [formFields, setFormFields] = useState<GenerationFields>({})
  const [generationError, setGenerationError] = useState('')
  const [generationMode, setGenerationMode] = useState<GenerationMode>('manual')
  const [instruction, setInstruction] = useState('')

  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [uploadType, setUploadType] = useState(UPLOAD_TYPES[0])
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const [detail, setDetail] = useState<DocumentDetail | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [canRemove, setCanRemove] = useState(false)
  const [documentStatusFilter, setDocumentStatusFilter] = useState<'all' | 'draft' | 'pending_review' | 'approved'>('all')
  const [editorContent, setEditorContent] = useState('')
  const [editorTitle, setEditorTitle] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorLoading, setEditorLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [rejectionReason, setRejectionReason] = useState('')
  const [reviewChecks, setReviewChecks] = useState<ReviewCheck[]>([])
  const [reviewOutstanding, setReviewOutstanding] = useState<string[]>([])

  const loadDocuments = useCallback(async () => {
    const { data, error } = await supabase
      .from('documents')
      .select('id, title, type, status, created_at')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
    if (!error && data) setDocuments(data as DocumentRecord[])
  }, [projectId])

  useEffect(() => {
    // Defer the initial fetch so React does not warn about a synchronous
    // setState call during the effect body.
    const timeout = window.setTimeout(() => { void loadDocuments() }, 0)
    return () => window.clearTimeout(timeout)
  }, [loadDocuments])

  const authFetch = async (url: string, options: RequestInit = {}) => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) throw new Error('Not authenticated.')
    const isForm = options.body instanceof FormData
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(isForm ? {} : { 'Content-Type': 'application/json' }),
        ...(options.headers || {}),
      },
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
    return result
  }

  const openDocument = async (documentId: string, preserveMessage = false) => {
    setEditorLoading(true)
    if (!preserveMessage) { /* keep existing toast; preserveMessage only controls that */ }
    try {
      const result = await authFetch(`/api/documents/${documentId}`)
      setDetail(result.document)
      setCanEdit(Boolean(result.can_edit) && !readOnly)
      setCanRemove(Boolean(result.can_remove) && !readOnly)
      setEditorContent(result.document.content || '')
      setEditorTitle(result.document.title || '')
      setRejectionReason(result.document.review_comment || result.document.rejection_reason || '')
      setReviewChecks([])
      setReviewOutstanding([])
      setEditorOpen(true)
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not open document.' })
    } finally {
      setEditorLoading(false)
    }
  }

  const closeEditor = () => {
    setEditorOpen(false)
    setDetail(null)
    setCanEdit(false)
  }

  const refreshEditor = async () => {
    // Keep the success feedback visible while restoring the saved revision.
    if (detail) await openDocument(detail.id, true)
    await loadDocuments()
  }

  const downloadDocument = async (documentId: string, title: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        showToast({ type: 'error', text: 'Not authenticated.' })
        return
      }
      const response = await fetch(`/api/documents/${documentId}/download-pdf`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (!response.ok) {
        const result = await response.json().catch(() => ({}))
        showToast({ type: 'error', text: result.error || 'Could not download document.' })
        return
      }
      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const link = window.document.createElement('a')
      link.href = url
      link.download = `${title.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`
      window.document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
      showToast({ type: 'success', text: 'PDF downloaded. The editable document remains in the portal.' })
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not download document.' })
    }
  }

  const openGenerateModal = () => {
    if (readOnly) return
    setGenerateStep('type')
    setSelectedType(null)
    setFormFields({})
    setGenerationError('')
    
  }

  const chooseGenerationType = (type: GenerationType) => {
    setSelectedType(type)
    setFormFields(defaultGenerationFields(type))
    setGenerationMode('manual')
    setInstruction('')
    setGenerationError('')
  }

  const continueToForm = () => {
    if (!selectedType) {
      setGenerationError('Select a document type to continue.')
      return
    }
    setGenerationError('')
    // Order change only: choose document type, THEN choose how to generate,
    // then the matching screen. Types with no AI option skip the method step
    // and open the manual form directly. Nothing else changes.
    const type = normalizeGenerationType(selectedType)
    if (type && isAiGenerationType(type)) {
      setGenerationMode('manual')
      setGenerateStep('method')
    } else {
      setGenerationMode('manual')
      setGenerateStep('form')
    }
  }

  const updateGenerationField = (key: string, value: unknown) => {
    setFormFields((previous) => ({ ...previous, [key]: value }))
    setGenerationError('')
  }

  const submitGeneration = async (modeOverride?: GenerationMode) => {
    const type = selectedType && normalizeGenerationType(selectedType)
    if (!type) {
      setGenerationError('Select a document type first.')
      return
    }
    // Three generation methods (restored): manual / AI-auto / AI-instruction.
    const aiCapable = isAiGenerationType(type)
    const mode: GenerationMode = modeOverride ?? (aiCapable ? generationMode : 'manual')

    // Manual mode validates required fields; AI modes draft from recorded data.
    if (mode === 'manual') {
      const validationError = validateGenerationFields(type, formFields)
      if (validationError) {
        setGenerationError(validationError)
        return
      }
    }
    if (mode === 'instruction' && !instruction.trim()) {
      setGenerationError('Enter an instruction for AI generation.')
      return
    }

    setGenerating(true)
    setGenerationError('')
    // Open the editor immediately while generation is running; show a spinner.
    setGenerateStep(null)
    setDetail(null)
    setEditorOpen(true)
    setEditorLoading(true)

    try {
      const result = await authFetch('/api/generate-document', {
        method: 'POST',
        body: JSON.stringify({
          project_id: projectId,
          type,
          fields: formFields,
          mode,
          instruction: mode === 'instruction' ? instruction.trim() : undefined,
        }),
      })
      showToast({ type: 'success', text: result.message || 'Document created as a draft. Review and submit it for approval.' })
      await loadDocuments()
      if (result.document?.id) {
        await openDocument(result.document.id, true)
      }
    } catch (err: unknown) {
      setEditorOpen(false)
      setEditorLoading(false)
      setGenerationError(err instanceof Error ? err.message : 'Could not generate document.')
    } finally {
      // Always clear BOTH flags; `openDocument` also clears `editorLoading`,
      // but a failed `loadDocuments()` must not leave the spinner stuck.
      setEditorLoading(false)
      setGenerating(false)
    }
  }

  const handleUpload = async () => {
    if (!uploadFile) {
      showToast({ type: 'error', text: 'Choose a file to upload.' })
      return
    }
    setUploading(true)
    
    try {
      const formData = new FormData()
      formData.append('file', uploadFile)
      formData.append('type', uploadType)
      formData.append('title', uploadTitle.trim() || uploadFile.name)
      await authFetch(`/api/documents/${projectId}/upload`, {
        method: 'POST',
        body: formData,
      })
      setUploadModalOpen(false)
      setUploadFile(null)
      setUploadTitle('')
      showToast({ type: 'success', text: 'Document uploaded and submitted for review.' })
      await loadDocuments()
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not upload document.' })
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    if (!detail) return
    setSaving(true)
    
    try {
      await authFetch(`/api/documents/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: editorContent, title: editorTitle }),
      })
      showToast({ type: 'success', text: 'Document saved.' })
      await refreshEditor()
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not save document.' })
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async () => {
    if (!detail) return
    setSaving(true)
    
    try {
      const result = await authFetch(`/api/documents/${detail.id}/submit`, { method: 'POST' })
      showToast({ type: 'success', text: result.message || 'Document submitted for review.' })
      await refreshEditor()
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not submit document.' })
    } finally {
      setSaving(false)
    }
  }

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!detail) return
    const outstanding = outstandingRequirements(reviewChecks)
    if (decision === 'rejected' && !rejectionReason.trim() && outstanding.length === 0) {
      showToast({ type: 'error', text: 'Enter a reason so the creator can see what to correct.' })
      return
    }
    setSaving(true)

    // Communicate the specific requirements that were not met, in the existing
    // rejection-reason field. No schema change.
    const unmetNote = outstanding.length ? `Unmet requirements:\n- ${outstanding.join('\n- ')}` : ''
    const baseNote = rejectionReason.trim()
    const comment = [unmetNote, baseNote].filter(Boolean).join('\n\n') || null

    try {
      const result = await authFetch(`/api/documents/${detail.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          comment,
          revision_id: detail.current_revision_id,
        }),
      })
      showToast({ type: 'success', text: result.message || `Document ${decision}.` })
      await refreshEditor()
    } catch (err: unknown) {
      showToast({ type: 'error', text: err instanceof Error ? err.message : `Could not ${decision} document.` })
    } finally {
      setSaving(false)
    }
  }

  const filteredDocuments = documents.filter((doc) => documentStatusFilter === 'all' || doc.status === documentStatusFilter)

  const buttonStyle = { height: '36px', fontSize: '12px', padding: '0 14px' }
  const smallButtonStyle = { fontSize: '11px', padding: '4px 8px' }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!readOnly && (
          <button
            type="button"
            data-testid="generate-document-button"
            onClick={openGenerateModal}
            className="portal-btn-primary"
            style={buttonStyle}
          >
            Generate Document
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            data-testid="upload-document-button"
            onClick={() => setUploadModalOpen(true)}
            className="portal-btn-secondary"
            style={buttonStyle}
          >
            Upload Document
          </button>
        )}
        {/* Separate Review action (on documents, top; NOT on messages). Send a doc to a user for review; goes to Review; not blocking. */}
        {!readOnly && role !== 'administrator' && role !== 'client' && (
          <button
            type="button"
            data-testid="review-document-button"
            onClick={() => { document.querySelector('[data-testid="send-for-review"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); (document.querySelector('[data-testid="send-for-review"]') as HTMLDetailsElement | null)?.setAttribute('open','') }}
            className="portal-btn-secondary"
            style={buttonStyle}
            title="Send a document for review to a chosen user (not on messages)"
          >
            Review
          </button>
        )}
      </div>

      {message && (
        <div
          data-testid="documents-message"
          style={{ padding: '10px', borderRadius: '8px', background: message.type === 'success' ? 'var(--success-bg)' : 'var(--error-bg)', border: `1px solid ${message.type === 'success' ? 'var(--success-border)' : 'var(--error-border)'}`, color: message.type === 'success' ? 'var(--success-text)' : 'var(--error-text)', fontSize: '13px' }}
        >
          {message.text}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h3 style={{ margin: '4px 0 0', fontSize: '15px', fontWeight: 700, color: 'var(--heading)' }}>Documents ({filteredDocuments.length})</h3>
        <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
          Filter by status{' '}
          <select
            aria-label="Filter documents by status"
            data-testid="document-status-filter"
            value={documentStatusFilter}
            onChange={(event) => setDocumentStatusFilter(event.target.value as typeof documentStatusFilter)}
            style={{ height: 34, marginLeft: 6, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12 }}
          >
            <option value="all">All documents</option>
            <option value="draft">Draft</option>
            <option value="pending_review">Waiting for requested review</option>
            <option value="approved">Approved</option>
          </select>
        </label>
      </div>

      {filteredDocuments.length === 0 ? (
        <div style={{ color: 'var(--muted-light)', fontSize: '13px', paddingTop: '8px' }}>
          {readOnly ? 'No documents recorded for this project.' : 'No documents yet. Generate or upload one above.'}
        </div>
      ) : (
        <div style={{ border: '1px solid var(--border)', borderRadius: '10px', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
            <thead>
              <tr>
                {['Title', 'Type', 'Status', 'Created', 'Actions'].map((heading) => (
                  <th key={heading} style={{ padding: '12px 16px', background: 'var(--surface-alt)', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', textTransform: 'uppercase', borderBottom: '1px solid var(--border)' }}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredDocuments.map((doc) => (
                <tr key={doc.id} style={{ borderBottom: '1px solid var(--border-soft)' }}>
                  <td style={{ padding: '12px 16px', color: 'var(--text)', fontWeight: 600 }}>{doc.title}</td>
                  <td style={{ padding: '12px 16px', color: 'var(--muted)' }}>{doc.type}</td>
                  <td data-testid="document-status" style={{ padding: '12px 16px', color: doc.status === 'approved' ? 'var(--success-text)' : doc.status === 'pending_review' ? 'var(--warning-text, var(--muted))' : 'var(--muted)' }}>
                    {doc.type === 'SLA' && doc.status === 'signed' ? (
                      <span
                        data-testid="signed-sla-badge"
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 9999,
                          background: 'var(--success-bg)',
                          color: 'var(--success-text)',
                          border: '1px solid var(--success-border)',
                          fontSize: '12px',
                          fontWeight: 600,
                        }}
                      >
                        Signed SLA
                      </span>
                    ) : (
                      statusLabel(doc.status)
                    )}
                  </td>
                  <td style={{ padding: '12px 16px', color: 'var(--muted)' }}>{doc.created_at ? new Date(doc.created_at).toLocaleDateString() : '—'}</td>
                  <td style={{ padding: '12px 16px', color: 'var(--muted)' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" data-testid="open-document" onClick={() => openDocument(doc.id)} className="portal-btn-secondary" style={smallButtonStyle}>
                        Open
                      </button>
                      <button type="button" data-testid="download-document" onClick={() => downloadDocument(doc.id, doc.title)} className="portal-btn-secondary" style={smallButtonStyle}>
                        Download
                      </button>
                      {/* Remove always visible for staff; API allows removal only for draft or in-review documents */}
                      {!readOnly && (role === 'senior_dev_pm' || role === 'junior_developer') && (
                        <button type="button" data-testid="remove-document" onClick={async () => {
                          if (!window.confirm('Remove this document? Approved documents cannot be removed; draft and in-review documents will be soft-removed (data kept) and cannot be undone here.')) return
                          try {
                            const result = await authFetch(`/api/documents/${doc.id}/remove`, { method: 'POST' })
                            showToast({ type: 'success', text: result.message || 'Document removed.' })
                            await loadDocuments()
                          } catch (err: unknown) {
                            showToast({ type: 'error', text: err instanceof Error ? err.message : 'Could not remove document.' })
                          }
                        }} className="portal-btn-secondary" style={smallButtonStyle}>
                          Remove
                        </button>
                      )}

                      {!readOnly && doc.status === 'pending_review' && (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>Review in Open</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {generateStep && (
        <div className="portal-modal-overlay" data-testid="generate-modal" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ width: 'min(720px, 100%)', maxHeight: '90vh', overflow: 'auto', background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 12, padding: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.25)', position: 'relative' }}>
            {generating && (
            <div style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 12,
              zIndex: 100,
            }}>
              <div className="w-16 h-16 rounded-full border-4 border-white border-t-transparent animate-spin"></div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, color: 'var(--heading)' }}>Generate Document</h3>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                  {generateStep === 'type'
                    ? 'Choose the document type. The correct form, template and validation will open next.'
                    : `${GENERATION_CONFIG[selectedType!].label} · project and client are attached automatically.`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close generate document"
                onClick={() => setGenerateStep(null)}
                className="portal-btn-secondary"
                style={buttonStyle}
              >
                Close
              </button>
            </div>

            {generationError && (
              <div data-testid="generation-error" role="alert" style={{ padding: '9px 11px', marginBottom: 12, borderRadius: 8, background: 'var(--error-bg)', border: '1px solid var(--error-border)', color: 'var(--error-text)', fontSize: 12 }}>
                {generationError}
              </div>
            )}

            {generateStep === 'type' ? (

              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {GENERATION_TYPES.map((type) => {
                    const config = GENERATION_CONFIG[type]
                    const active = selectedType === type
                    return (
                      <button
                        key={type}
                        type="button"
                        data-testid={`generate-type-${type}`}
                        aria-pressed={active}
                        onClick={() => chooseGenerationType(type)}
                        style={{
                          textAlign: 'left',
                          padding: '12px 14px',
                          borderRadius: 10,
                          border: `1px solid ${active ? 'var(--accent-strong)' : 'var(--border)'}`,
                          background: active ? 'var(--accent-soft)' : 'var(--surface-alt)',
                          color: 'var(--text)',
                          cursor: 'pointer',
                        }}
                      >
                        <strong style={{ display: 'block', fontSize: 13, color: 'var(--heading)' }}>{config.label}</strong>
                        <span style={{ display: 'block', marginTop: 4, fontSize: 11, color: 'var(--muted)' }}>{config.description}</span>
                      </button>
                    )
                  })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                  <button type="button" onClick={() => setGenerateStep(null)} className="portal-btn-secondary" style={buttonStyle}>Cancel</button>
                  <button
                    type="button"
                    data-testid="generate-continue"
                    onClick={continueToForm}
                    disabled={!selectedType}
                    className="portal-btn-primary"
                    style={{ ...buttonStyle, opacity: selectedType ? 1 : 0.55 }}
                  >
                    Continue
                  </button>
                </div>
              </>
            
) : generateStep === 'method' ? (
              <>
                <button type="button" onClick={() => setGenerateStep('type')} className="portal-btn-secondary" style={{ ...smallButtonStyle, marginBottom: 14 }}>Back</button>
                <div style={{ marginBottom: 14 }} data-testid="generate-mode-picker">
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>How to generate</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" data-testid="generate-mode-manual" aria-pressed={generationMode === 'manual'} onClick={() => { setGenerationMode('manual'); setGenerateStep('form') }} className={`portal-btn-secondary`} style={{ ...buttonStyle, borderColor: generationMode === 'manual' ? 'var(--accent-strong)' : undefined, background: generationMode === 'manual' ? 'var(--accent-soft)' : undefined }}>Manual</button>
                    {isAiGenerationType(selectedType!) && (
                      <>
                        <button type="button" data-testid="generate-mode-auto" aria-pressed={generationMode === 'auto'} onClick={() => { setGenerationMode('auto'); submitGeneration('auto') }} className={`portal-btn-secondary`} style={{ ...buttonStyle, borderColor: generationMode === 'auto' ? 'var(--accent-strong)' : undefined, background: generationMode === 'auto' ? 'var(--accent-soft)' : undefined }}>AI · generate automatically</button>
                        <button type="button" data-testid="generate-mode-instruction" aria-pressed={generationMode === 'instruction'} onClick={() => { setGenerationMode('instruction'); setGenerateStep('instruction') }} className={`portal-btn-secondary`} style={{ ...buttonStyle, borderColor: generationMode === 'instruction' ? 'var(--accent-strong)' : undefined, background: generationMode === 'instruction' ? 'var(--accent-soft)' : undefined }}>AI · with instruction</button>
                      </>
                    )}
                  </div>
                </div>
              </>
) : generateStep === 'instruction' ? (
              <>
                <button type="button" onClick={() => setGenerateStep('method')} className="portal-btn-secondary" style={{ ...smallButtonStyle, marginBottom: 14 }}>Back</button>
                <div style={{ marginBottom: 14 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Instruction for AI</label>
                  <textarea data-testid="generate-instruction" value={instruction} onChange={(e) => setInstruction(e.target.value)} rows={3} placeholder="e.g. Emphasise SLA response times and exclusions; keep concise." style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" onClick={() => setGenerateStep('method')} className="portal-btn-secondary" style={buttonStyle}>Back</button>
                  <button type="button" data-testid="generate-submit" onClick={() => submitGeneration('instruction')} disabled={generating} className="portal-btn-primary" style={buttonStyle}>{generating ? 'Generating…' : 'Generate Draft'}</button>
                </div>
              </>
) : (
              <>
                <button type="button" onClick={() => setGenerateStep(isAiGenerationType(normalizeGenerationType(selectedType!) ?? selectedType!) ? 'method' : 'type')} className="portal-btn-secondary" style={{ ...smallButtonStyle, marginBottom: 14 }}>Back</button>
{GENERATION_CONFIG[selectedType!].fields.map((field) => (
                  <DynamicField
                    key={field.key}
                    field={field}
                    value={formFields[field.key]}
                    onChange={(value) => updateGenerationField(field.key, value)}
                    compactStyle={{ width: '100%', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
                  />
                ))}
                <p style={{ fontSize: 11, color: 'var(--muted)', margin: '2px 0 14px' }}>
                  The draft is saved in the portal and submitted for senior review by you afterwards. No financial values are invented.
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" onClick={() => setGenerateStep(isAiGenerationType(normalizeGenerationType(selectedType!) ?? selectedType!) ? 'method' : 'type')} className="portal-btn-secondary" style={buttonStyle}>Back</button>
                  <button type="button" data-testid="generate-submit" onClick={() => submitGeneration('manual')} disabled={generating} className="portal-btn-primary" style={buttonStyle}>{generating ? 'Generating…' : 'Generate Draft'}</button>
                </div>
              </>
)}
          </div>
        </div>
      )}

      {uploadModalOpen && (
        <div className="portal-modal-overlay" data-testid="upload-modal" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ width: 'min(440px, 100%)', background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 12, padding: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            <h3 style={{ margin: '0 0 14px', fontSize: 17, color: 'var(--heading)' }}>Upload Document</h3>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Document type</label>
            <select
              data-testid="upload-type-select"
              aria-label="Upload document type"
              value={uploadType}
              onChange={(event) => setUploadType(event.target.value)}
              style={{ width: '100%', height: 38, marginBottom: 12, padding: '0 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
            >
              {UPLOAD_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Title (optional)</label>
            <input
              data-testid="upload-title-input"
              aria-label="Upload title"
              value={uploadTitle}
              onChange={(event) => setUploadTitle(event.target.value)}
              style={{ width: '100%', height: 38, marginBottom: 12, padding: '0 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
            />
            <label htmlFor="document-file-input" style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }} data-testid="upload-file-label">Add file</label>
            <input
              id="document-file-input"
              type="file"
              data-testid="upload-file-input"
              aria-label="Add file"
              accept=".pdf,.doc,.docx,.txt,.md"
              onChange={(event) => setUploadFile(event.target.files?.[0] || null)}
              style={{ width: '100%', marginBottom: 8, fontSize: 12, color: 'var(--text)' }}
            />
            <p style={{ margin: '0 0 16px', fontSize: 11, color: 'var(--muted)' }}>
              Choose a PDF, Word, text or Markdown file, then click Upload.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setUploadModalOpen(false)} className="portal-btn-secondary" style={buttonStyle}>Cancel</button>
              <button type="button" data-testid="upload-submit" onClick={handleUpload} disabled={uploading} className="portal-btn-primary" style={buttonStyle}>
                {uploading ? 'Uploading…' : 'Upload'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editorOpen && (
        <div className="portal-modal-overlay" data-testid="document-editor" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ width: 'min(860px, 100%)', maxHeight: '90vh', overflow: 'auto', background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 12, padding: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, color: 'var(--heading)' }}>{detail?.title}</h3>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                  {detail?.type} · {statusLabel(detail?.status || '')}
                  {detail?.project ? ` · ${detail.project.name}` : ''}
                  {detail?.project?.clients?.name ? ` · ${detail.project.clients.name}` : ''}
                </p>
              </div>
              <button type="button" onClick={closeEditor} className="portal-btn-secondary" style={smallButtonStyle}>Close</button>
            </div>

            {editorLoading ? (
              <div data-testid="document-generating-spinner" role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--muted)', padding: 12 }}>
                <span className="portal-spinner" aria-hidden="true" style={{ width: 18, height: 18, borderRadius: '50%', border: '2px solid var(--border)', borderTopColor: 'var(--accent-strong)', display: 'inline-block' }} />
                <span>{generating ? 'Generating document…' : 'Loading document…'}</span>
                <style>{`.portal-spinner { animation: portal-spin 0.7s linear infinite; } @keyframes portal-spin { to { transform: rotate(360deg); } }`}</style>
              </div>
            ) : detail && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, padding: '12px', marginBottom: 14, border: '1px solid var(--border-soft)', borderRadius: 8, background: 'var(--surface-alt)', fontSize: 12 }}>
                  <span><strong>Created by:</strong> {detail.created_by_name}</span>
                  <span><strong>Created:</strong> {formatDate(detail.created_at)}</span>
                  <span><strong>Last edited by:</strong> {detail.last_edited_by_name}</span>
                  <span><strong>Last edited:</strong> {formatDate(detail.last_edited_at)}</span>
                  <span><strong>Revision:</strong> {detail.revision_no ?? '—'}</span>
                  {detail.uploaded_file_name && <span><strong>Uploaded file:</strong> {detail.uploaded_file_name}</span>}
                </div>

                {detail.rejection_reason && (
                  <div style={{ padding: '10px', marginBottom: 14, borderRadius: 8, background: 'var(--error-bg)', border: '1px solid var(--error-border)', color: 'var(--error-text)', fontSize: 13 }} data-testid="rejection-reason-display">
                    <strong>Rejection reason:</strong> {detail.rejection_reason}
                  </div>
                )}

                {detail.review_comment && (
                  <div style={{ padding: '10px', marginBottom: 14, borderRadius: 8, background: 'var(--surface-alt)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 13 }} data-testid="review-comment-display">
                    <strong>Review comment:</strong> {detail.review_comment}
                  </div>
                )}

                <input
                  aria-label="Document title"
                  data-testid="editor-title"
                  value={editorTitle}
                  onChange={(event) => setEditorTitle(event.target.value)}
                  disabled={!canEdit}
                  style={{ width: '100%', height: 38, marginBottom: 10, padding: '0 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
                />
                <textarea
                  aria-label="Document content"
                  data-testid="document-content"
                  value={editorContent}
                  onChange={(event) => setEditorContent(event.target.value)}
                  disabled={!canEdit}
                  rows={16}
                  style={{ width: '100%', padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, lineHeight: 1.5, resize: 'vertical' }}
                />

                {!readOnly && (
                  <ReviewChecklist
                    key={detail.id}
                    type={detail.type}
                    title={detail.title}
                    content={editorContent || detail.content}
                    projectName={detail.project?.name}
                    clientName={detail.project?.clients?.name}
                    onChange={(checks, outstanding) => { setReviewChecks(checks); setReviewOutstanding(outstanding) }}
                  />
                )}

                {!readOnly && detail.status === 'pending_review' && detail.can_approve && (
                  <div style={{ marginTop: 12 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Review note / rejection reason</label>
                    <textarea
                      aria-label="Review note"
                      data-testid="rejection-reason"
                      value={rejectionReason}
                      onChange={(event) => setRejectionReason(event.target.value)}
                      rows={3}
                      style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      {detail.can_approve && (
                        <button type="button" data-testid="approve-document" onClick={() => handleDecision('approved')} disabled={saving} className="portal-btn-primary" style={buttonStyle}>Approve</button>
                      )}
                    </div>
                  </div>
                )}

                {!readOnly && (
                  <SendForReview
                    projectId={projectId}
                    documentId={detail.id}
                    documentTitle={detail.title}
                    documentType={detail.type}
                    outstanding={reviewOutstanding}
                    onSent={() => { void loadDocuments(); window.dispatchEvent(new CustomEvent('review-requests:changed')) }}
                  />
                )}

                <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                  {canEdit && (
                    <button type="button" data-testid="save-document" onClick={handleSave} disabled={saving} className="portal-btn-primary" style={buttonStyle}>{saving ? 'Saving…' : 'Save Changes'}</button>
                  )}
                  <button type="button" data-testid="download-pdf" onClick={() => downloadDocument(detail.id, detail.title)} className="portal-btn-secondary" style={buttonStyle}>Download PDF</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
