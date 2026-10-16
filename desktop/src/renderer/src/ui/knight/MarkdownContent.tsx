import React from 'react'

interface MarkdownContentProps {
  content: string
  className?: string
}

/**
 * Safely parses inline markdown tokens (bold, italic, inline code, links).
 * Builds React elements directly without dangerouslySetInnerHTML.
 */
function renderInline(text: string): React.ReactNode[] {
  const elements: React.ReactNode[] = []
  // Regex to match:
  // 1. Links: [text](url)
  // 2. Inline code: `code`
  // 3. Bold/Italic: ***text***
  // 4. Bold: **text**
  // 5. Italic: *text* or _text_
  const tokenRegex = /(\[([^\]]+)\]\(([^)]+)\))|(`([^`]+)`)|(\*\*\*([^*]+)\*\*\*)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(_([^_]+)_)/g

  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(text.slice(lastIndex, match.index))
    }

    const key = `inline-${match.index}`

    if (match[1]) {
      // Link: [text](url)
      const linkText = match[2]
      const linkUrl = match[3]
      elements.push(
        <a
          key={key}
          href={linkUrl}
          target="_blank"
          rel="noreferrer"
          style={{ color: 'var(--accent)', textDecoration: 'underline' }}
        >
          {linkText}
        </a>
      )
    } else if (match[4]) {
      // Inline code: `code`
      elements.push(
        <code
          key={key}
          style={{
            background: 'rgba(255, 255, 255, 0.1)',
            padding: '2px 5px',
            borderRadius: 4,
            fontSize: '0.9em',
            fontFamily: 'monospace'
          }}
        >
          {match[5]}
        </code>
      )
    } else if (match[6]) {
      // Bold + Italic: ***text***
      elements.push(
        <strong key={key}>
          <em>{match[7]}</em>
        </strong>
      )
    } else if (match[8]) {
      // Bold: **text**
      elements.push(<strong key={key}>{match[9]}</strong>)
    } else if (match[10]) {
      // Italic: *text*
      elements.push(<em key={key}>{match[11]}</em>)
    } else if (match[12]) {
      // Italic: _text_
      elements.push(<em key={key}>{match[13]}</em>)
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex))
  }

  return elements
}

/**
 * Safe, minimal React Markdown renderer (paragraphs, lists, headings, and inlines).
 * Avoids dangerouslySetInnerHTML entirely.
 */
export const MarkdownContent = React.memo(function MarkdownContent({
  content,
  className
}: MarkdownContentProps) {
  if (!content) return null

  // Split into blocks by double newlines
  const rawBlocks = content.split(/\n\s*\n/)

  return (
    <div className={className} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {rawBlocks.map((block, blockIdx) => {
        const trimmed = block.trim()
        if (!trimmed) return null

        const lines = trimmed.split('\n').map((l) => l.trim())

        // Check if list (all lines start with bullet or dash)
        const isBulletList = lines.every((l) => /^[-*•]\s+/.test(l))
        if (isBulletList) {
          return (
            <ul
              key={blockIdx}
              style={{
                margin: 0,
                paddingLeft: 22,
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}
            >
              {lines.map((line, lineIdx) => {
                const itemText = line.replace(/^[-*•]\s+/, '')
                return <li key={lineIdx}>{renderInline(itemText)}</li>
              })}
            </ul>
          )
        }

        // Check if numbered list
        const isNumberedList = lines.every((l) => /^\d+\.\s+/.test(l))
        if (isNumberedList) {
          return (
            <ol
              key={blockIdx}
              style={{
                margin: 0,
                paddingLeft: 22,
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}
            >
              {lines.map((line, lineIdx) => {
                const itemText = line.replace(/^\d+\.\s+/, '')
                return <li key={lineIdx}>{renderInline(itemText)}</li>
              })}
            </ol>
          )
        }

        // Check if heading
        if (trimmed.startsWith('# ')) {
          return (
            <h2 key={blockIdx} style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
              {renderInline(trimmed.slice(2))}
            </h2>
          )
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={blockIdx} style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
              {renderInline(trimmed.slice(3))}
            </h3>
          )
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={blockIdx} style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              {renderInline(trimmed.slice(4))}
            </h4>
          )
        }

        // Regular paragraph
        return (
          <p key={blockIdx} style={{ margin: 0, lineHeight: 1.55 }}>
            {lines.map((line, lineIdx) => (
              <React.Fragment key={lineIdx}>
                {lineIdx > 0 && <br />}
                {renderInline(line)}
              </React.Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
})
