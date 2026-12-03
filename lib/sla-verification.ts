import type { SupabaseClient } from '@supabase/supabase-js'

// SERVER-ONLY. Reads the sister system's `signed_documents` table through the
// trusted server client only after the caller has passed the project-access
// gate. A document handed off by / pulled from the sister system is the client
// agreement signal; filenames, titles and upload metadata are not used as
// proof of signing.

export type SlaState = 'signed' | 'awaiting_signature' | 'in_progress' | 'unconfirmed' | 'invalidated'

export type SlaVerificationResult = {
  verified: boolean
  state: SlaState
  signedAt: string | null
  message: string
}

type SignedDocumentRow = {
  id: string
  external_status: string | null
  external_pulled_at: string | null
  created_at: string | null
  updated_at: string | null
  source_document_id: string | null
  revision_id: string | null
}

// A declined agreement is shown as declined until the document is regenerated.
const DECLINED_STATUSES = new Set([
  'declined',
  'decline',
  'client_declined',
  'rejected',
])

// Cancelled or replaced records no longer represent the current agreement.
const INVALID_STATUSES = new Set([
  'cancelled',
  'canceled',
  'replaced',
  'invalidated',
  'superseded',
  'void',
  'voided',
  'expired',
])

function normalizeStatus(value: string | null): string {
  if (!value) return ''
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function sortTime(row: SignedDocumentRow): string {
  return row.external_pulled_at || row.updated_at || row.created_at || ''
}

function compareRows(a: SignedDocumentRow, b: SignedDocumentRow): number {
  const byActivity = sortTime(b).localeCompare(sortTime(a))
  if (byActivity !== 0) return byActivity
  return (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
}

function result(state: SlaState, message: string, signedAt: string | null = null): SlaVerificationResult {
  return { verified: state === 'signed', state, message, signedAt }
}

export async function verifySignedSla(
  admin: SupabaseClient,
  projectId: string
): Promise<SlaVerificationResult> {
  const { data: signedRows } = await admin
    .from('signed_documents')
    .select('id, external_status, external_pulled_at, created_at, updated_at, source_document_id, revision_id')
    .eq('project_id', projectId)

  const pulledDocuments = (signedRows || []) as SignedDocumentRow[]
  if (pulledDocuments.length === 0) {
    return result(
      'awaiting_signature',
      'SLA Awaiting Client Signature. No document has been pulled from the sister system for this project.'
    )
  }

  const latest = [...pulledDocuments].sort(compareRows)[0]
  const status = normalizeStatus(latest.external_status)

  if (DECLINED_STATUSES.has(status)) {
    return result(
      'invalidated',
      'SLA Declined. Generate and send a new document for client signature.'
    )
  }

  if (INVALID_STATUSES.has(status)) {
    return result(
      'invalidated',
      'The SLA was cancelled, replaced or invalidated. Client agreement is not confirmed.'
    )
  }

  // Any document pulled from the sister system counts as the signed SLA,
  // regardless of its document link or the exact external status wording.
  const signedAt = latest.external_pulled_at || latest.updated_at || latest.created_at || null
  return result(
    'signed',
    'SLA Signed: ✓ A signed document was pulled from the external signing service.',
    signedAt
  )
}

// Returns the documents whose current revision was declined externally,
// including invoices and SLAs. Regenerating a document creates a new current
// revision, which clears the declined flag without changing stored status.
export async function getExternallyDeclinedDocumentIds(
  admin: SupabaseClient,
  projectId: string
): Promise<string[]> {
  const { data: rows } = await admin
    .from('signed_documents')
    .select('external_status, source_document_id, revision_id')
    .eq('project_id', projectId)

  const declinedRows = (rows || []).filter((row) =>
    DECLINED_STATUSES.has(normalizeStatus(row.external_status))
  )
  if (declinedRows.length === 0) return []

  const revisionIds = declinedRows
    .map((row) => row.revision_id)
    .filter((value): value is string => Boolean(value))
  const revisionToDocument = new Map<string, string>()
  if (revisionIds.length) {
    const { data: revisions } = await admin
      .from('document_revisions')
      .select('id, document_id')
      .in('id', revisionIds)
    for (const revision of revisions || []) {
      if (revision.id && revision.document_id) revisionToDocument.set(revision.id, revision.document_id)
    }
  }

  const documentIds = new Set<string>()
  for (const row of declinedRows) {
    if (row.source_document_id) documentIds.add(row.source_document_id)
    const revisionDocumentId = row.revision_id ? revisionToDocument.get(row.revision_id) : null
    if (revisionDocumentId) documentIds.add(revisionDocumentId)
  }
  if (documentIds.size === 0) return []

  const { data: documents } = await admin
    .from('documents')
    .select('id, type, current_revision_id')
    .eq('project_id', projectId)
    .in('id', [...documentIds])
    .is('deleted_at', null)

  const eligible = new Map(
    ((documents || []) as Array<{ id: string; type: string | null; current_revision_id: string | null }>)
      .map((doc) => [doc.id, doc])
  )

  const declinedDocumentIds = new Set<string>()
  for (const row of declinedRows) {
    let documentId: string | null = null
    if (row.source_document_id && eligible.has(row.source_document_id)) {
      documentId = row.source_document_id
    } else if (row.revision_id) {
      documentId = revisionToDocument.get(row.revision_id) || null
    }
    if (!documentId) continue
    const doc = eligible.get(documentId)
    if (!doc) continue
    // A regenerated document has a newer current revision than the declined one.
    if (row.revision_id && doc.current_revision_id && row.revision_id !== doc.current_revision_id) {
      continue
    }
    declinedDocumentIds.add(documentId)
  }

  return [...declinedDocumentIds]
}
