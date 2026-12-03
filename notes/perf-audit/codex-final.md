[Full audit report](</home/knight/Desktop/projects/knight-music/notes/perf-audit/findings-gpt.md>)  
The static review found 50 issues, including 13 high-severity findings.  
Commit `52e83c7` improves warm starts. Cold starts and stall recovery still have gaps.  
Playback recovery depends on the media clock, which can stop during a stall.  
Navidrome startup can compete with gapless preparation, AutoMix, and downloads.  
YouTube can accept a failed range probe and wait for a complete server-side download.  
YouTube search waits for five requests and can report failures as empty results.  
Recognition sends its first WAV clip at five seconds and has no overall deadline.  
Malformed durations and lyric timestamps can trap. The reported crashes remain unverified.  
Only the report was written. No builds or device tests were run.