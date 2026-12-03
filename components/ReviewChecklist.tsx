'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  buildReviewChecklist,
  outstandingRequirements,
  type ReviewCheck,
} from '@/lib/document-review-checklist'

export type ReviewChecklistProps = {
  type?: string | null
  title?: string | null
  content?: string | null
  projectName?: string | null
  clientName?: string | null
  onChange?: (checks: ReviewCheck[], outstanding: string[]) => void
}

// Unobtrusive dropdown review checklist. Each requirement has its own
// checkbox; satisfied requirements are auto-checked; outstanding are shown.
// Toggles are UI-only (no schema change); unmet items flow into rejection.
export default function ReviewChecklist(props: ReviewChecklistProps) {
  const base = useMemo(
    () =>
      buildReviewChecklist({
        type: props.type,
        title: props.title,
        content: props.content,
        projectName: props.projectName,
        clientName: props.clientName,
      }),
    [props.type, props.title, props.content, props.projectName, props.clientName]
  )

  const [overrides, setOverrides] = useState<Record<string, boolean>>({})

  const checks = useMemo<ReviewCheck[]>(
    () => base.map((c) => (c.key in overrides ? { ...c, satisfied: overrides[c.key] } : c)),
    [base, overrides]
  )

  const outstanding = outstandingRequirements(checks)

  useEffect(() => {
    props.onChange?.(checks, outstanding)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checks])

  const toggle = (key: string, satisfied: boolean) => {
    setOverrides((prev) => ({ ...prev, [key]: satisfied }))
  }

  return (
    <details
      data-testid="review-checklist"
      style={{
        marginBottom: 14,
        borderRadius: 8,
        border: '1px solid var(--border)',
        background: 'var(--surface-alt)',
        padding: '10px 12px',
        fontSize: 13,
      }}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--heading)' }}>
        Review checklist
        <span style={{ color: outstanding.length ? 'var(--warning-text, var(--muted))' : 'var(--success-text)', marginLeft: 8, fontWeight: 500 }}>
          {outstanding.length ? `${outstanding.length} outstanding` : 'all satisfied'}
        </span>
      </summary>

      <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }}>
        {checks.map((check) => (
          <li key={check.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
            <input
              type="checkbox"
              data-testid={`review-check-${check.key}`}
              checked={check.satisfied}
              onChange={(e) => toggle(check.key, e.target.checked)}
            />
            <span style={{ color: check.satisfied ? 'var(--muted)' : 'var(--text)' }}>{check.label}</span>
            {!check.satisfied && (
              <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--warning-text, var(--muted))' }}>outstanding</span>
            )}
          </li>
        ))}
      </ul>

      {outstanding.length > 0 && (
        <div
          data-testid="review-outstanding"
          style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-soft)', color: 'var(--muted)', fontSize: 12 }}
        >
          <strong style={{ color: 'var(--text)' }}>Outstanding requirements:</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {outstanding.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </details>
  )
}
