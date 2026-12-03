import { NextRequest, NextResponse } from 'next/server'
import { writeAudit } from '@/lib/audit'
import { createClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { ALL_ROLES, denyBusinessOperation, requireRole } from '@/lib/authz'

function getAuthenticatedClient(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    return createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } } }
    )
  }
  return supabase
}

// ─── GET /api/projects ───────────────────────────────────────────────────────
// List projects with client info. Supports filtering by client.
export async function GET(req: NextRequest) {
  const denied = await requireRole(
    req,
    ALL_ROLES,
    'You do not have permission to view projects.'
  )
  if (denied) return denied
  try {
    const client = getAuthenticatedClient(req)
    const { searchParams } = new URL(req.url)
    const clientId = searchParams.get('client_id')

    let query = client
      .from('projects')
      .select(`
        id,
        project_reference,
        name,
        description,
        stage,
        status,
        created_at,
        clients(client_code, name, email, primary_contact)
      `)
      .order('created_at', { ascending: false })

    if (clientId) {
      query = query.eq('client_id', clientId)
    }

    const { data, error } = await query

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// ─── POST /api/projects ──────────────────────────────────────────────────────
// Create a new project for an existing client. Discovery-led creation goes
// through /api/discovery/approve, which creates the client first.
export async function POST(req: NextRequest) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied
  try {
    const client = getAuthenticatedClient(req)
    const body = await req.json()

    const { data: { user }, error: userError } = await client.auth.getUser()
    if (userError || !user) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })
    }

    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single()

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Could not load user profile.' }, { status: 401 })
    }

    // No compulsory restriction: any active user can create projects.
    // (One administrator has highest authority; everyone else is a project manager.)
    if (profile.is_active === false) {
      return NextResponse.json(
        { error: 'Your account is not active.' },
        { status: 403 }
      )
    }

    const { client_id, name, description } = body

    if (!name?.trim()) {
      return NextResponse.json({ error: 'Project name is required.' }, { status: 400 })
    }
    if (!client_id) {
      return NextResponse.json({ error: 'An existing client is required.' }, { status: 400 })
    }

    // Generate a unique project reference
    const projectRef = `PRJ-${Date.now().toString(36).toUpperCase()}`

    // INSERT ... RETURNING evaluates the scoped SELECT policy before the
    // creator's AFTER INSERT assignment can be read back. Insert with the
    // caller's client so RLS still enforces who may create, then read the
    // committed row through the service-role client for the response.
    const { error: insertError } = await client.from('projects').insert({
      project_reference: projectRef,
      client_id,
      name: name.trim(),
      description: description?.trim() || null,
      stage: 'create_project',
      status: 'draft',
      created_by: user.id,
    })
    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 })
    }

    const admin = getSupabaseAdmin()
    const { data, error } = await admin
      .from('projects')
      .select(`
        *,
        clients(client_code, name, email, primary_contact)
      `)
      .eq('project_reference', projectRef)
      .eq('created_by', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || 'Could not load the created project.' },
        { status: 500 }
      )
    }

    // Sequential auto-document generation (PRD, SRS, Handover) after project creation.
    // Each document is verified before starting the next. If any generation fails,
    // the project still exists and remaining docs continue. Documents get
    // status='draft' + revision status='pending_review', matching discovery/approve.
    const docResults: Record<string, { success: boolean; error?: string }> = {}

    const generateDoc = async (
      docType: string,
      title: string,
      content: string,
    ) => {
      try {
        // 1. Create document record (status: draft)
        const { data: docData, error: docErr } = await supabase
          .from('documents')
          .insert({
            project_id: data.id,
            title,
            type: docType,
            status: 'draft',
          })
          .select('id')
          .single()
        if (docErr || !docData) throw new Error(docErr?.message || 'Failed to create document')

        // 2. Create first revision with pending_review status
        const { data: revData, error: revErr } = await supabase
          .from('document_revisions')
          .insert({
            document_id: docData.id,
            revision_no: 1,
            ai_generated: true,
            created_by: user.id,
            status: 'pending_review',
            content,
          })
          .select('id')
          .single()
        if (revErr || !revData) throw new Error(revErr?.message || 'Failed to create revision')

        // 3. Link revision to document
        await supabase.from('documents').update({ current_revision_id: revData.id }).eq('id', docData.id)

        // 4. Create initial version row
        await supabase.from('document_versions').insert({
          document_id: docData.id,
          revision_id: revData.id,
          version_no: 1,
          title,
          content,
          change_summary: 'Auto-generated from project creation',
          created_by: user.id,
        })

        docResults[docType] = { success: true }
      } catch (err: unknown) {
        docResults[docType] = {
          success: false,
          error: err instanceof Error ? err.message : 'Unknown error',
        }
      }
    }

    await generateDoc('Specification (SOW)', `${data.client_name} - Product Requirements Document (PRD)`, `# Product Requirements Document (PRD)\n\n## Project Title\n${data.client_name}\n\n## Client Information\n- **Company:** ${data.client_name || '—'}\n- **Primary Contact:** ${data.primary_contact || '—'}\n- **Email:** ${data.email || '—'}\n- **Phone:** ${data.phone || '—'}\n- **Address:** ${data.company_address || '—'}\n- **Industry:** ${data.industry || '—'}\n\n## Project Overview\nThis PRD defines the requirements for a client portal project for ${data.client_name}, created from the manual project creation flow.\n\n## Background\nThe client requires a digital solution to manage their client relationships and project delivery more effectively.\n\n## Problem Statement\nCurrent processes are manual and inefficient.\n\n## Business Objectives\nImprove operational efficiency and client satisfaction.\n\n## Functional Requirements\n- User authentication and role-based access control\n- Client and project dashboards\n- Document storage and sharing\n- Communication and collaboration tools\n\n## Non-Functional Requirements\n- System must be accessible via web browser\n- Data must be stored securely with appropriate access controls\n\n## Stakeholders\n- Primary Contact: ${data.primary_contact || '—'}\n- Client: ${data.client_name || '—'}\n\n## Expected Deliverables\nFunctional client portal application\n\n---\n*Auto-generated from project creation on ${new Date().toISOString()}*\n*Document status: Pending Review*\n`)

    await generateDoc('Technical Architecture', `${data.client_name} - Software Requirements Specification (SRS)`, `# Software Requirements Specification (SRS)\n\n## 1. Introduction\n\n### 1.1 Purpose\nThis SRS specifies the software requirements for the ${data.client_name} client portal project.\n\n### 1.2 System Overview\nA web-based client serving portal that enables ${data.client_name || 'the client'} to manage their client relationships, track projects, and store documents.\n\n## 2. System Functionality\n\n### 2.1 Client Management\n- Create, read, update, and delete client records\n- Store client contact information and company details\n\n### 2.2 Project Management\n- Create and track projects associated with clients\n- Assign project stages and statuses\n\n## 3. Functional Requirements\n\n### 3.1 Discovery Workflow\n- Capture discovery meeting transcripts\n- Automatic client creation upon discovery meeting approval\n- Automatic document generation (PRD, SRS, Handover)\n\n${data.business_requirements || '—'}\n\n## 4. Non-Functional Requirements\n\n### 4.1 Performance\n- Page load time under 3 seconds for standard operations\n\n### 4.2 Security\n- All access requires authentication\n- Role-based authorization enforced server-side\n\n## 5. User Roles\n- Administrator: Full system access\n- Senior Developer / PM: Create clients, projects\n- Junior Developer: View and assist\n\n## 6. Data Requirements\n- Client records: name, code, contact, address, industry\n- Project records: reference, name, stage, status, client association\n- Document records: title, type, content, version, approval status\n\n---\n*Auto-generated from project creation on ${new Date().toISOString()}*\n*Document status: Pending Review*\n`)

    await generateDoc('Handover Dossier', `${data.client_name} - Developer Handover Document`, `# Developer Handover Document\n\n# Project: ${data.client_name}\n\n## Client Information\n- **Company:** ${data.client_name || '—'}\n- **Primary Contact:** ${data.primary_contact || '—'}\n- **Email:** ${data.email || '—'}\n- **Phone:** ${data.phone || '—'}\n- **Address:** ${data.company_address || '—'}\n- **Industry:** ${data.industry || '—'}\n\n## Project Overview\nThis project involves delivering a client serving portal for ${data.client_name}.\n\n## Approved Requirements\n### Business Requirements\n${data.business_requirements || '—'}\n\n### Client Objectives\n${data.client_objectives || '—'}\n\n### Required Services\n${data.required_services || '—'}\n\n## Functional Specifications\n- Client portal with authentication\n- Client and project management dashboard\n- Document upload and retrieval\n- Activity audit trail\n\n## Project Scope\n**In Scope:**\n- Client information management\n- Project creation and tracking\n- Document storage and versioning\n- User role management\n\n**Out of Scope:**\n- Mobile native application\n- Third-party integrations beyond authentication\n- Payment processing\n\n## Technical Requirements\n- Next.js frontend with Supabase backend\n- Role-based access control\n- PostgreSQL database with RLS\n\n## Outstanding Questions\n${data.additional_notes || '—'}\n\n## Acceptance Criteria\n- Client can access the portal and view their information\n- Project manager can create and track projects\n- Documents can be uploaded, versioned, and approved\n- All user actions are auditable\n\n---\n*Auto-generated Developer Handover on ${new Date().toISOString()}*\n*Document status: Pending Review*\n`)

    // Audit entry
    await writeAudit(client, {
      action: 'project.created',
      entity_type: 'project',
      entity_id: data.id,
      after_value: {
        project_reference: data.project_reference,
        name: data.name,
        client_id: data.client_id,
        source: 'existing_client',
        document_generation: docResults,
      },
    })

    return NextResponse.json({ data, document_generation: docResults }, { status: 201 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
