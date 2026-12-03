import type { ButtonHTMLAttributes } from 'react'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }

export function IconButton({ label, className = '', children, ...props }: Props) {
  return (
    <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} {...props}>
      {children}
    </button>
  )
}
