import { memo } from "react";
import type { Song } from "@/core/api/models";
import { useCurrentSong, usePlayer } from "@/core/playback/playerEngine";
import { Artwork } from "./Artwork";
import { formatTime } from "./format";
import { openSongMenu, type SongMenuOptions } from "./SongMenu";

interface Props {
  song: Song;
  /** Album pages show track numbers; lists elsewhere show artwork. */
  number?: number;
  showArtwork?: boolean;
  onPlay: () => void;
  /** Extra context-menu actions (queue index / playlist) for right-click. */
  menu?: SongMenuOptions;
}

export const SongRow = memo(function SongRow({
  song,
  number,
  showArtwork,
  onPlay,
  menu,
}: Props) {
  const current = useCurrentSong();
  const isPlaying = usePlayer((s) => s.isPlaying);
  const active = current?.id === song.id;
  return (
    <div
      className={`song-row${active ? " active" : ""}`}
      onDoubleClick={onPlay}
      onClick={onPlay}
      onContextMenu={(e) => {
        e.preventDefault();
        openSongMenu(e, song, menu);
      }}
      role="button"
    >
      {showArtwork ? (
        <div className="song-art">
          <Artwork coverArt={song.coverArt} size={44} radius={6} />
        </div>
      ) : (
        <div className="song-num secondary">
          {active ? <Bars playing={isPlaying} /> : number}
        </div>
      )}
      <div className="song-text">
        <div className="song-title one-line">{song.title}</div>
        {showArtwork && (
          <div className="song-sub one-line secondary">{song.artist}</div>
        )}
      </div>
      <div className="song-time secondary">{formatTime(song.duration)}</div>
    </div>
  );
});

function Bars({ playing }: { playing: boolean }) {
  return (
    <span className={`eq${playing ? " playing" : ""}`} aria-label="Now playing">
      <i />
      <i />
      <i />
    </span>
  );
}
