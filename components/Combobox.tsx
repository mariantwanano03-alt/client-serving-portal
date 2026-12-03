'use client'

import React, { useState, useCallback, useEffect } from 'react'

type ComboboxOption = {
  value: string
  label: string
  // Optional extra data for the display
  [key: string]: any
}

type ComboboxProps = {
  options: ComboboxOption[]
  /** Currently selected value */
  value?: string
  /** On value change */
  onChange: (value: string) => void
  /** Aria-label for the input */
  label: string
  /** Placeholder text */
  placeholder?: string
  /** Minimum character count before searching (default 0) */
  minSearchLength?: number
  /** Whether the combobox is disabled */
  disabled?: boolean
  /** Called when Escape is pressed */
  onEscape?: () => void
  /** Called when an option is selected */
  onSelect?: (option: ComboboxOption) => void
}

/**
 * A reusable combobox (searchable dropdown) component.
 * Click the input to open the dropdown, type to filter, esc to close.
 */
export default function Combobox({
  options,
  value,
  onChange,
  label,
  placeholder = 'Select...',
  minSearchLength = 0,
  disabled = false,
  onEscape,
  onSelect,
}: ComboboxProps) {
  const [inputValue, setInputValue] = useState(value || '')
  const [open, setOpen] = useState(false)
  const [filteredOptions, setFilteredOptions] = useState<ComboboxOption[]>(options)

  // Filter options based on input value
  useEffect(() => {
    if (!open) return
    const term = inputValue.trim().toLowerCase()
    if (term.length < minSearchLength) {
      setFilteredOptions(options)
      return
    }
    const matches = options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(term) ||
        opt.value.toLowerCase().includes(term)
    )
    setFilteredOptions(matches)
  }, [inputValue, open, minSearchLength, options])

  // Close on escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(false)
        if (onEscape) onEscape()
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [open, onEscape])

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const term = e.target.value.trim()
      setInputValue(term)
      if (term.length >= minSearchLength) {
        const matches = options.filter(
          (opt) =>
            opt.label.toLowerCase().includes(term.toLowerCase()) ||
            opt.value.toLowerCase().includes(term.toLowerCase())
        )
        setFilteredOptions(matches)
      } else {
        setFilteredOptions(options)
      }
      onChange(term)
    },
    [minSearchLength, onChange]
  )

  const handleOptionSelect = useCallback(
    (opt: ComboboxOption) => {
      setInputValue(opt.value)
      setOpen(false)
      onChange(opt.value)
      onSelect?.(opt)
    },
    [onChange, onSelect]
  )

  return (
    <div className="combobox-wrapper" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <label className="combobox-label" style={{ fontSize: 12, color: 'var(--muted)' }}>
        {label}
      </label>
      <div
        className="combobox"
        onClick={() => setOpen(!open)}
        role="button"
        tabIndex={open ? 0 : -1}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            setOpen(true)
          } else if (e.key === 'Escape') {
            setOpen(false)
            onEscape?.()
          }
        }}
      >
        <span
          className="combobox-selected"
          style={{ width: '100%', padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, color: 'var(--text)' }}
        >
          {inputValue || placeholder}
        </span>
        <svg
          className="combobox-arrow"
          aria-hidden="true"
          viewBox="0 0 24 24"
          style={{
            width: 16,
            height: 16,
            marginLeft: 8,
            color: 'var(--muted)',
          }}
        >
          <path
            fill="currentColor"
            d="M7.41 8.59L10.59 11.75L14.29 8.25L15.5 9.46L19.73 5.23L20.94 4.02L12.68 12.38L4.38 4.08L5.59 2.87L7.41 8.59Z"
          />
        </svg>
      </div>

      {open && (
        <div
          className="combobox-dropdown"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            marginTop: 4,
            border: '1px solid var(--border)',
            borderRadius: 8,
            background: 'var(--surface)',
            maxHeight: 300,
            overflowY: 'auto',
            zIndex: 100,
            fontSize: 13,
          }}
        >
          {filteredOptions.length === 0
            ? (
              <div
                className="combobox-no-results"
                style={{
                  padding: 12,
                  color: 'var(--muted)',
                  fontStyle: 'italic',
                }}
              >
                No matching {placeholder.toLowerCase()}
              </div>
            )
            : null}
          <div
            role="listbox"
            style={{ maxHeight: '260px', overflow: 'auto' }}
          >
            {filteredOptions.map((opt) => (
              <div
                key={opt.value}
                role="option"
                style={{
                  padding: '8px 12px',
                  cursor: 'pointer',
                  borderRadius: 4,
                  margin: '2px 4px',
                  background: opt.value === inputValue ? 'var(--primary)' : 'transparent',
                }}
                onClick={() => handleOptionSelect(opt)}
                onMouseOver={() => {}}
                tabIndex={0}
              >
                {opt.label}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

Combobox.displayName = 'Combobox'
