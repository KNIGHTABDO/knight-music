import type { LucideIcon } from 'lucide-react'
import {
  BookOpen,
  Download,
  Folder,
  Globe,
  Image as ImageIcon,
  Quote,
  Settings,
  Tag
} from 'lucide-react'

export interface ToolStepInfo {
  label: string
  icon: LucideIcon
}

/**
 * Derives a human-friendly status label and Lucide icon from the tool name and arguments JSON.
 * Faithful port of ToolStepLabel.swift.
 */
export function toolStepLabel(name: string, argumentsJSON: string): ToolStepInfo {
  const lowerName = (name ?? '').toLowerCase()
  const lowerArgs = (argumentsJSON ?? '').toLowerCase()

  let command = ''
  if (argumentsJSON) {
    try {
      const parsed = JSON.parse(argumentsJSON)
      if (parsed && typeof parsed.command === 'string') {
        command = parsed.command.toLowerCase()
      } else if (parsed && typeof parsed.preview === 'string') {
        command = parsed.preview.toLowerCase()
      }
    } catch {
      // not JSON or raw string
    }
  }

  const combined = `${lowerName} ${lowerArgs} ${command}`

  if (combined.includes('yt-dlp')) {
    return { label: 'Downloading audio', icon: Download }
  }
  if (combined.includes('ffmpeg')) {
    return { label: 'Tagging & embedding cover', icon: Tag }
  }
  if (combined.includes('itunes.apple.com') || lowerName.includes('itunes')) {
    return { label: 'Fetching cover art', icon: ImageIcon }
  }
  if (combined.includes('lrclib')) {
    return { label: 'Fetching synced lyrics', icon: Quote }
  }
  if (
    lowerName === 'search_files' ||
    lowerName === 'ls' ||
    lowerName === 'find' ||
    command.includes('find ') ||
    command.includes('ls ') ||
    combined.includes('search_files')
  ) {
    return { label: 'Checking your library', icon: Folder }
  }
  if (lowerName === 'skill_view' || combined.includes('skill_view')) {
    return { label: 'Reading music skill', icon: BookOpen }
  }
  if (combined.includes('web_search') || combined.includes('browser')) {
    return { label: 'Searching the web', icon: Globe }
  }

  return { label: 'Working…', icon: Settings }
}
