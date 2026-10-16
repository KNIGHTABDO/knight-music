import { Play, Shuffle } from 'lucide-react'
import { useLiveQuery } from '@/core/library/db'
import { artistQueries } from '@/core/library/artistQueries'
import { player } from '@/core/playback/playerEngine'
import { Page } from '../design/Page'
import { SongRow } from '../design/SongRow'

export function ArtistTopSongs({ id }: { id: string }) {
  const artist = useLiveQuery(() => artistQueries.artist(id), ['artist'], [id])
  const songs =
    useLiveQuery(
      () => artistQueries.topSongs(id, artist?.name),
      ['topSong', 'song'],
      [id, artist?.name]
    ) ?? []

  const title = artist ? `${artist.name} — Top Songs` : 'Top Songs'

  return (
    <Page title={title}>
      <div style={{ display: 'flex', gap: '12px', margin: '8px 0 20px' }}>
        <button
          className="glass-button prominent"
          style={{ minWidth: '130px' }}
          onClick={() => player.play(songs, 0, false)}
          disabled={songs.length === 0}
        >
          <Play size={18} fill="currentColor" /> Play
        </button>
        <button
          className="glass-button"
          style={{ minWidth: '130px' }}
          onClick={() => player.play(songs, 0, true)}
          disabled={songs.length === 0}
        >
          <Shuffle size={18} /> Shuffle
        </button>
      </div>

      <div className="song-list" style={{ display: 'flex', flexDirection: 'column' }}>
        {songs.map((song, index) => (
          <SongRow
            key={song.id}
            song={song}
            number={index + 1}
            showArtwork
            onPlay={() => player.play(songs, index)}
          />
        ))}
      </div>

      {songs.length === 0 && (
        <div className="empty-note secondary">No top songs available for this artist.</div>
      )}
    </Page>
  )
}
