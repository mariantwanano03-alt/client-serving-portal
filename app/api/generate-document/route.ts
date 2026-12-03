import { NextResponse } from 'next/server'
import { AI_MODEL, AI_MODEL_VERSION, generateAiDocumentContent } from '@/lib/ai-document-generation'
import { writeAudit } from '@/lib/audit'
import { denyBusinessOperation, resolveCaller } from '@/lib/authz'
import {
  AI_GENERATED_LABEL,
  buildGeneratedContent,
  defaultGenerationFields,
  GENERATION_CONFIG,
  isAiGenerationType,
  labelForGenerationType,
  normalizeGenerationMode,
  normalizeGenerationType,
  validateGenerationFields,
  type FinancialContext,
  type GeneratedDocumentInput,
  type GenerationFields,
} from '@/lib/document-generation'
import { canAccessProject } from '@/lib/project-access'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'

// ─── POST /api/generate-document ─────────────────────────────────────────
// Generate a document from the REAL details already stored for the project:
// project/client records, reviewed discovery facts and the recorded financial
// overview. The document is always saved as an editable draft and must pass
// the existing senior review workflow before it can be approved.
export async function POST(req: Request) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (resolved.response || !resolved.caller) return resolved.response
  const caller = resolved.caller
  const user = caller.user

  try {
    const body = await req.json()
    const projectId = typeof body?.project_id === 'string' ? body.project_id.trim() : ''
    const requestedType = body?.type
    const title = typeof body?.title === 'string' ? body.title.trim() : ''
    const persist = body?.persist !== false
    const mode = normalizeGenerationMode(body?.mode)
    const instruction = typeof body?.instruction === 'string' ? body.instruction.trim().slice(0, 1000) : ''

    if (!projectId) {
      return NextResponse.json({ error: 'A project is required.' }, { status: 400 })
    }

    const type = normalizeGenerationType(requestedType)
    if (!type) {
      return NextResponse.json({ error: 'Choose a supported document type.' }, { status: 400 })
    }
    if (!mode) {
      return NextResponse.json({ error: 'Choose a supported generation method.' }, { status: 400 })
    }
    if (mode !== 'manual' && !isAiGenerationType(type)) {
      return NextResponse.json(
        { error: 'AI generation is not available for this document type. Continue manually.' },
        { status: 400 }
      )
    }
    if (mode === 'instruction' && !instruction) {
      return NextResponse.json({ error: 'Enter an instruction for AI generation.' }, { status: 400 })
    }

    const fields: GenerationFields =
      body?.fields && typeof body.fields === 'object' && !Array.isArray(body.fields)
        ? (body.fields as GenerationFields)
        : defaultGenerationFields(type)

    if (mode === 'manual') {
      const validationError = validateGenerationFields(type, fields)
      if (validationError) {
        return NextResponse.json({ error: validationError }, { status: 400 })
      }
    }

    // Caller-scoped reads keep project, document and financial visibility
    // enforced by RLS before any trusted writer is used.
    const { data: project, error: projError } = await caller.db
      .from('projects')
      .select('id, project_reference, name, description, stage, status, client_id, clients(name, primary_contact, email, phone)')
      .eq('id', projectId)
      .maybeSingle()

    if (projError || !project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
    }
    const client = Array.isArray(project.clients) ? project.clients[0] : project.clients

    const admin = getSupabaseAdmin()
    if (!(await canAccessProject(admin, user.id, caller.role, project.id))) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    const { data: financialRow } = await caller.db
      .from('pts_deposit_overview')
      .select('currency, reference, due_date, required_cents, paid_cents, outstanding_cents, status, requirement_status')
      .eq('project_id', project.id)
      .order('reference', { ascending: true })
      .limit(1)
      .maybeSingle()

    const financial: FinancialContext | null = financialRow
      ? {
          currency: (financialRow.currency as string | null) ?? null,
          reference: (financialRow.reference as string | null) ?? null,
          dueDate: (financialRow.due_date as string | null) ?? null,
          requiredCents: Number(financialRow.required_cents) || 0,
          paidCents: Number(financialRow.paid_cents) || 0,
          outstandingCents: Number(financialRow.outstanding_cents) || 0,
          status: (financialRow.status as string | null) ?? null,
          requirementStatus: (financialRow.requirement_status as string | null) ?? null,
        }
      : null

    const { data: existingDocs } = await caller.db
      .from('documents')
      .select('id, type, title, status, current_revision_id')
      .eq('project_id', project.id)

    // Compute the document title BEFORE the idempotency check, which references it.
    const docTitle = (title || `${labelForGenerationType(type)} — ${project.name}`).slice(0, 200)

    // ─── Idempotency check ──────────────────────────────────────────────
    // If a document of this type and title already exists for the project and
    // already has a revision (i.e. was previously persisted), return it so
    // that re-triggering the same generation does not create a duplicate.
    // When persist is not set (preview mode) we allow the flow so the UI can
    // show a preview without side effects.
    const incomingPersist = body?.persist
    const alreadyPersisted = existingDocs?.some(
      (d) => d.type === type && d.title === docTitle && d.current_revision_id !== null
    )
    if (alreadyPersisted && incomingPersist !== false) {
      const existing = existingDocs!.find(
        (d) => d.type === type && d.title === docTitle && d.current_revision_id !== null
      )
      return NextResponse.json({
        id: existing!.id,
        title: existing!.title,
        type: existing!.type,
        status: existing!.status,
      })
    }
    // ─────────────────────────────────────────────────────────────────────

    const revisionIds = (existingDocs || [])
      .map((doc) => doc.current_revision_id)
      .filter((id): id is string => Boolean(id))

    let revisions: { document_id: string; content: string | null }[] = []
    if (revisionIds.length) {
      const { data } = await caller.db
        .from('document_revisions')
        .select('document_id, content')
        .in('id', revisionIds)
      revisions = (data || []) as typeof revisions
    }

    const facts: Record<string, string> = {}
    let transcript = ''
    for (const revision of revisions) {
      const content = revision.content || ''
      // Discovery facts were stored as "- **Label:** value" by project creation.
      for (const line of content.split(/\r?\n/)) {
        const match = line.match(/^\s*[-*]\s*\*\*(.+?):\*\*\s*(.+)$/)
        if (match) facts[match[1].trim()] = match[2].trim()
      }
      const documentType = (existingDocs || []).find((doc) => doc.id === revision.document_id)?.type
      if (documentType === 'Transcript' || /^## (?:Meeting transcript|Transcript)\s*$/im.test(content)) {
        const section = content.replace(/^[\s\S]*?## (?:Meeting transcript|Transcript)\s*\n/i, '').split(/\n---/)[0].trim()
        if (section && section.length > transcript.length) transcript = section
      }
    }

    // Read the source meeting records as well, so notes and transcript are not
    // lost when a document revision has not been created for them.
    if (project.client_id) {
      const { data: meetings } = await caller.db
        .from('discovery_meetings')
        .select('meeting_date, business_requirements, client_objectives, problems_challenges, required_services, additional_notes, transcript_text')
        .eq('client_id', project.client_id)
        .order('meeting_date', { ascending: false })
        .limit(3)

      for (const meeting of meetings || []) {
        const meetingDate = meeting.meeting_date ? ` (${meeting.meeting_date})` : ''
        const meetingFacts: [string, unknown][] = [
          [`Discovery business requirements${meetingDate}`, meeting.business_requirements],
          [`Discovery client objectives${meetingDate}`, meeting.client_objectives],
          [`Discovery problems and challenges${meetingDate}`, meeting.problems_challenges],
          [`Discovery required services${meetingDate}`, meeting.required_services],
          [`Discovery additional notes${meetingDate}`, meeting.additional_notes],
        ]
        for (const [label, value] of meetingFacts) {
          if (typeof value === 'string' && value.trim()) facts[label] = value.trim()
        }
        if (typeof meeting.transcript_text === 'string' && meeting.transcript_text.trim().length > transcript.length) {
          transcript = meeting.transcript_text.trim()
        }
      }
    }

    const { data: requirementRows } = await caller.db
      .from('requirements')
      .select('requirement_ref, title, description, priority, status')
      .eq('project_id', project.id)
      .order('requirement_ref', { ascending: true })

    for (const requirement of requirementRows || []) {
      const detail = [requirement.title, requirement.description, requirement.priority, requirement.status]
        .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
        .join(' — ')
      if (detail) facts[`Requirement ${requirement.requirement_ref}`] = detail
    }

    transcript = transcript.slice(0, 20_000)

    const inputData: GeneratedDocumentInput = {
      type,
      title: docTitle,
      project: {
        name: project.name,
        reference: project.project_reference,
        description: project.description || '',
        stage: project.stage || '',
        status: project.status || '',
      },
      client: {
        name: client?.name || 'Not recorded',
        primaryContact: client?.primary_contact || '',
        email: client?.email || '',
        phone: client?.phone || '',
      },
      facts,
      transcript,
      fields,
      financial,
    }

    const isAi = mode === 'auto' || mode === 'instruction'
    let content: string
    let aiGenerated = false
    if (isAi) {
      try {
        content = await generateAiDocumentContent({ type, data: inputData, mode, instruction })
        aiGenerated = true
      } catch {
        // AI service unavailable / timed out / returned nothing — fall back to
        // the deterministic draft builder so document generation never breaks.
        content = buildGeneratedContent(inputData)
      }
    } else {
      content = buildGeneratedContent(inputData)
    }
    const aiGeneratedAt = aiGenerated ? new Date().toISOString() : null

    const aiMetadata = {
      ai_generated: aiGenerated,
      ai_model: aiGenerated ? AI_MODEL : null,
      ai_model_version: aiGenerated ? AI_MODEL_VERSION : null,
      ai_generated_at: aiGeneratedAt,
    }

    if (!persist) {
      return NextResponse.json({ content, title: docTitle, type, status: 'draft', mode, ...aiMetadata })
    }

    const { data: document, error: documentError } = await admin
      .from('documents')
      .insert({
        project_id: project.id,
        title: docTitle,
        type,
        status: 'draft',
      })
      .select('id, project_id, title, type, status')
      .single()

    if (documentError || !document) {
      return NextResponse.json({ error: documentError?.message || 'Failed to create document.' }, { status: 500 })
    }

    const { data: revision, error: revisionError } = await admin
      .from('document_revisions')
      .insert({
        document_id: document.id,
        revision_no: 1,
        ...aiMetadata,
        created_by: user.id,
        status: 'draft',
        source: aiGenerated ? 'ai' : 'manual',
        content,
      })
      .select('id, revision_no, content, status')
      .single()

    if (revisionError || !revision) {
      return NextResponse.json({ error: revisionError?.message || 'Failed to create document revision.' }, { status: 500 })
    }

    await admin.from('document_versions').insert({
      document_id: document.id,
      revision_id: revision.id,
      version_no: 1,
      title: document.title,
      content,
      change_summary: aiGenerated
        ? `${AI_GENERATED_LABEL} ${GENERATION_CONFIG[type].label} drafted from stored project and discovery data`
        : `Generated ${GENERATION_CONFIG[type].label} from stored project and discovery data`,
      created_by: user.id,
    })

    await admin
      .from('documents')
      .update({ current_revision_id: revision.id })
      .eq('id', document.id)

    // Mark any prior signed document of the same type as superseded so the
    // newly generated version becomes the current agreement without deleting
    // the signed history. Only documents whose current_revision_id points at
    // a signed revision are superseded; superseded docs keep their rows.
    const priorSameTypeSigned = (existingDocs || []).filter(
      (doc) => doc.type === type && doc.status === 'signed'
    )
    for (const prior of priorSameTypeSigned) {
      if (prior.id === document.id) continue
      await admin
        .from('document_revisions')
        .update({ status: 'superseded' })
        .eq('document_id', prior.id)
        .eq('status', 'signed')
    }

    await writeAudit(caller.db, {
      action: 'document.generated',
      entity_type: 'document',
      entity_id: document.id,
      after_value: {
        status: 'draft',
        project_id: project.id,
        project_name: project.name,
        title: document.title,
        type,
        revision_no: 1,
        mode,
        ...aiMetadata,
      },
    })

    return NextResponse.json({
      message: aiGenerated
        ? `${AI_GENERATED_LABEL} ${labelForGenerationType(type)} created as a draft. Review it, then submit it for review.`
        : `${labelForGenerationType(type)} created as a draft. Review it, then submit it for review.`,
      document: {
        ...document,
        current_revision_id: revision.id,
        revision_no: revision.revision_no,
        content,
        status: 'draft',
        ...aiMetadata,
      },
      mode,
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 }
    )
  }
}
