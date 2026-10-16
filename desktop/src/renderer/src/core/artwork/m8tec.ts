export type M8tecSearchOutcome =
  | { kind: 'found'; square?: string; tall?: string }
  | { kind: 'miss' }
  | { kind: 'transient' }

interface M8tecReply {
  url?: string
  url_tall?: string
}

/**
 * Searches m8tec mirror for Apple Music style animated artwork master playlists.
 */
export async function searchM8tec(artist: string, album: string): Promise<M8tecSearchOutcome> {
  const url = new URL('https://artwork.m8tec.top/api/v1/artwork/search')
  url.searchParams.set('artist', artist)
  url.searchParams.set('album', album)

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    const res = await fetch(url.toString(), { signal: controller.signal })
    clearTimeout(timer)

    if (res.status >= 500 && res.status <= 599) {
      return { kind: 'transient' }
    }
    if (res.status !== 200) {
      return { kind: 'miss' }
    }

    const json = (await res.json()) as M8tecReply
    const square = json.url?.trim() || undefined
    const tall = json.url_tall?.trim() || undefined

    if (!square && !tall) {
      return { kind: 'miss' }
    }
    return { kind: 'found', square, tall }
  } catch {
    return { kind: 'transient' }
  }
}
