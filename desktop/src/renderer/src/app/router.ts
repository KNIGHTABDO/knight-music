import { create } from 'zustand'

/** Top-level destinations (sidebar items), like the iOS TabView tabs + Library TabSection. */
export type Section =
  | 'home'
  | 'search'
  | 'knight'
  | 'settings'
  | 'artists'
  | 'albums'
  | 'songs'
  | 'favoriteArtists'
  | 'favoriteAlbums'
  | 'favoriteSongs'
  | 'downloads'
  | 'radio'
  | 'genres'
  | 'playlists'

/** Pushed destinations (Routes.swift). */
export type Route =
  | { kind: 'album'; id: string }
  | { kind: 'artist'; id: string }
  | { kind: 'artistTopSongs'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'genre'; name: string }
  | { kind: 'albumList'; title: string; homeKind: string }
  | { kind: 'settingsPage'; page: string }

interface RouterState {
  section: Section
  /** One stack per section, so switching sections keeps where you were (like tabs). */
  stacks: Partial<Record<Section, Route[]>>
}

export const useRouter = create<RouterState>(() => ({ section: 'home', stacks: {} }))

export const router = {
  select(section: Section): void {
    const s = useRouter.getState()
    // Re-selecting the current section pops to its root, like tapping a tab twice.
    if (s.section === section) useRouter.setState({ stacks: { ...s.stacks, [section]: [] } })
    else useRouter.setState({ section })
  },
  push(route: Route): void {
    const s = useRouter.getState()
    useRouter.setState({ stacks: { ...s.stacks, [s.section]: [...(s.stacks[s.section] ?? []), route] } })
  },
  pop(): void {
    const s = useRouter.getState()
    const stack = s.stacks[s.section] ?? []
    if (stack.length) useRouter.setState({ stacks: { ...s.stacks, [s.section]: stack.slice(0, -1) } })
  },
  /** Jumps to a section and opens a route there (e.g. "Go to Album" from the player). */
  open(section: Section, route: Route): void {
    const s = useRouter.getState()
    useRouter.setState({ section, stacks: { ...s.stacks, [section]: [route] } })
  }
}

export function useCurrentRoute(): { section: Section; route?: Route; depth: number } {
  const section = useRouter((s) => s.section)
  const stack = useRouter((s) => s.stacks[s.section])
  return { section, route: stack?.[stack.length - 1], depth: stack?.length ?? 0 }
}
