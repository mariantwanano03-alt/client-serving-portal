// Pure, shared review-checklist derivation. No DB schema change; no secrets.
// Safe for client + server. The checklist is COMPUTED from existing data
// (document type + generated template structure + project/client info +
// scanning the body for missing-information markers). Per-requirement manual
// toggles are UI-state only; unmet requirements are surfaced for rejection and
// recorded in the EXISTING `approvals.comment` / rejection-reason fields.

export type ReviewCheck = { key: string; label: string; satisfied: boolean }

export type ReviewChecklistInput = {
  type?: string | null
  title?: string | null
  content?: string | null
  projectName?: string | null
  clientName?: string | null
}

// Wording that indicates missing / unconfirmed / editable information.
const MISSING_PATTERNS: RegExp[] = [
  /not recorded/i,
  /not provided/i,
  /not supplied/i,
  /not captured/i,
  /not available/i,
  /not specified/i,
  /not stated/i,
  /not given/i,
  /not recorded\./i,
  /no details/i,
  /no confirmed discovery/i,
  /no information/i,
  /no financial record/i,
  /no transcript/i,
  /\btbd\b/i,
  /\btba\b/i,
  /\btodo\b/i,
  /\bxxx\b/i,
  /placeholder/i,
  /\[editable/i,
  /\[enter/i,
  /\[add/i,
  /\[fill/i,
  /\[insert/i,
  /\[missing/i,
  /\[provide/i,
  /\[specify/i,
  /\[describe/i,
  /\[name/i,
  /\[amount/i,
  /\[date/i,
  /\[your /i,
  /\[client/i,
  /\[project/i,
]

// Required sections per known document type. Unknown types fall back to
// generic checks only. Extendable; requires no schema change.
const TYPE_REQUIRED_SECTIONS: Record<string, string[]> = {
  SLA: ['Service Terms', 'Responsibilities'],
  Proposal: ['Project Overview', 'Objectives', 'Scope', 'Proposed Solution'],
  Requirements: ['Functional Requirements', 'Non-Functional Requirements'],
  Timeline: ['Timeline'],
  Quotation: ['Line Items'],
  'Purchase Order': ['Order Details', 'Line Items'],
  Invoice: ['Invoice Details', 'Line Items'],
  PRD: ['Project Overview'],
  SRS: ['Functional Requirements'],
  Handover: [],
}

const LEGACY_TYPE_ALIASES: Record<string, string> = {
  PRD: 'PRD',
  SRS: 'SRS',
  'Specification (SOW)': 'Proposal',
  'Service Level Agreement': 'SLA',
  'Service Level Agreement (SLA)': 'SLA',
}

function hasText(value: string | null | undefined): boolean {
  return !!value && value.trim().length > 0
}

function containsMissingMarker(value: string): boolean {
  return MISSING_PATTERNS.some((pattern) => pattern.test(value))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Extract the body of a `## Section` matching `headingRegex`. '' if absent. */
function extractSection(content: string, headingRegex: RegExp): string {
  const lines = content.split(/\r?\n/)
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (/^#{1,6}\s/.test(lines[i]) && headingRegex.test(lines[i].replace(/^#{1,6}\s*/, '').trim())) {
      start = i
      break
    }
  }
  if (start === -1) return ''
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,6}\s/.test(lines[i])) {
      end = i
      break
    }
  }
  return lines.slice(start + 1, end).join('\n').trim()
}

function sectionSatisfied(content: string, sectionName: string): boolean {
  const headingRegex = new RegExp(escapeRegExp(sectionName), 'i')
  const headingPresent = lines(content).some(
    (line) => /^#{1,6}\s/.test(line) && headingRegex.test(line.replace(/^#{1,6}\s*/, '').trim())
  )
  if (!headingPresent) return false
  const body = extractSection(content, headingRegex)
  if (!hasText(body)) return false
  if (containsMissingMarker(body)) return false
  return true
}

function lines(content: string): string[] {
  return content.split(/\r?\n/)
}

function canonicalType(type?: string | null): string {
  if (!type) return ''
  const trimmed = type.trim()
  return LEGACY_TYPE_ALIASES[trimmed] || trimmed
}

/**
 * Build the review checklist for a document. Returns every requirement with
 * `satisfied` derived from existing data. Unsatisfied requirements stay
 * `satisfied: false`.
 */
export function buildReviewChecklist(input: ReviewChecklistInput): ReviewCheck[] {
  const type = canonicalType(input.type)
  const content = input.content || ''
  const title = input.title || ''
  const checks: ReviewCheck[] = []

  // ─── Generic requirements (any reviewable document) ──────────────────────
  checks.push({
    key: 'title',
    label: 'Document has a title',
    satisfied: hasText(title) && !containsMissingMarker(title),
  })
  checks.push({
    key: 'content',
    label: 'Document body is not empty',
    satisfied: hasText(content),
  })
  checks.push({
    key: 'no-missing',
    label: 'No missing or placeholder information remains',
    satisfied: hasText(content) && !containsMissingMarker(content),
  })
  checks.push({
    key: 'client',
    label: 'Client information is attached or clearly marked',
    satisfied:
      hasText(input.clientName) ||
      /client not recorded|client not provided|client not available|client is unassigned|unassigned/i.test(content),
  })
  checks.push({
    key: 'project',
    label: 'Project information is attached',
    satisfied: hasText(input.projectName),
  })

  // ─── Type-specific required sections ─────────────────────────────────────
  const required = TYPE_REQUIRED_SECTIONS[type] || []
  for (const sectionName of required) {
    checks.push({
      key: `section:${sectionName}`,
      label: `Required section present and completed: ${sectionName}`,
      satisfied: sectionSatisfied(content, sectionName),
    })
  }

  return checks
}

/** Convenience: which requirements are still outstanding. */
export function outstandingRequirements(checks: ReviewCheck[]): string[] {
  return checks.filter((c) => !c.satisfied).map((c) => c.label)
}
