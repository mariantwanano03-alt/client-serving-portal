import type { SupabaseClient } from '@supabase/supabase-js'
import type { Role } from './authz'

// SERVER-ONLY. Project visibility is role-based: seniors may work across the
// delivery portfolio, juniors only on projects where they hold an active
// assignment. Administrators are read-only and never pass these write gates.
export async function canAccessProject(
  db: SupabaseClient,
  callerId: string,
  role: Role,
  projectId: string
): Promise<boolean> {
  if (role === 'senior_dev_pm') {
    const { data, error } = await db
      .from('projects')
      .select('id')
      .eq('id', projectId)
      .maybeSingle()
    return !error && Boolean(data)
  }

  if (role === 'junior_developer') {
    const { data, error } = await db
      .from('assignments')
      .select('id')
      .eq('project_id', projectId)
      .eq('developer_user_id', callerId)
      .eq('is_active', true)
      .maybeSingle()
    return !error && Boolean(data)
  }

  return false
}

// A reviewer may edit/comment/return ONLY a document sent to them for review.
// This never grants project visibility; canAccessProject remains unchanged.
export async function canReviewDocument(
  db: SupabaseClient,
  callerId: string,
  documentId: string
): Promise<boolean> {
  const { data: revisions } = await db
    .from('document_revisions')
    .select('id')
    .eq('document_id', documentId)
  const revisionIds = (revisions || []).map((r) => r.id)
  if (revisionIds.length === 0) return false

  const { count, error } = await db
    .from('reviews')
    .select('id', { count: 'exact', head: true })
    .in('revision_id', revisionIds)
    .eq('reviewer_id', callerId)
    .eq('outcome', 'sent_for_review')
  return !error && (count || 0) > 0
}
