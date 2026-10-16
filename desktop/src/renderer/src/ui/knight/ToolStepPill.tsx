import React from 'react'
import { Check, Loader2 } from 'lucide-react'
import type { ToolStep } from '@/core/hermes/conversationStore'
import { toolStepLabel } from '@/core/hermes/toolStepLabel'

interface ToolStepPillProps {
  step: ToolStep
}

export const ToolStepPill = React.memo(function ToolStepPill({ step }: ToolStepPillProps) {
  const { icon: ToolIcon, label } = toolStepLabel(step.name, step.argumentsJSON)
  const displayLabel = step.label || label

  return (
    <div className={`knight-tool-pill ${step.isRunning ? 'running' : ''}`}>
      {step.isRunning ? (
        <Loader2
          size={12}
          className="settings-spinner"
          style={{ width: 12, height: 12, borderWidth: 1.5, flexShrink: 0 }}
        />
      ) : (
        <Check size={12} style={{ color: '#34c759', flexShrink: 0 }} strokeWidth={2.5} />
      )}

      <ToolIcon size={12} style={{ color: 'var(--label-2)', flexShrink: 0 }} />

      <span style={{ whiteSpace: 'nowrap' }}>{displayLabel}</span>
    </div>
  )
})
