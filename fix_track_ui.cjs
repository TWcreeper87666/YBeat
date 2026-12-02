const fs = require('fs');
function edit(file, pairs) {
  const p = 'src/ui/' + file;
  let s = fs.readFileSync(p, 'utf8');
  for (const [a,b] of pairs) {
    if (!s.includes(a)) throw Error(`${file}: missing ${a}`);
    s = s.replaceAll(a,b);
  }
  fs.writeFileSync(p,s);
}
edit('aeboard/AeBoardPanel.tsx', [["track: 0, in: 0", "trackId: x.tracks.video[0].id, in: 0"]]);
edit('aeboard/AeProps.tsx', [["f.track === track", "f.trackId === st.lastTake?.tracks.fx[track]?.id"]]);
edit('aeboard/rows.tsx', [["c.trackId === 0", "c.trackId === takeById(take?.id)?.tracks.video[0]?.id"]]);
edit('AnimPanel.tsx', [["s.activeTrack.idx", "trackIndex(s.tracks, 'video', s.activeTrack.id)"], ["track: 0, take:", "trackId: a.trackId, take:"]]);
edit('animTrial.ts', [["s.activeTrack.idx", "trackIndex(s.tracks, 'video', s.activeTrack.id)"], ["{ ...item, track: top, start:", "{ ...item, trackId: 'trial-top', start:"], ["{ ...item, track: 1, start:", "{ ...item, trackId: 'trial-top', start:"], ["tracks: { video: [{}, {}], fx: [], audio: [] }", "tracks: { video: [{ id: under.trackId }, { id: 'trial-top' }], fx: [], audio: [] }"]]);
edit('previewSample.ts', [["tracks: { video: [{}], fx: [], audio: [] }", "tracks: { video: [{ id: a.trackId }], fx: [], audio: [] }"]]);
edit('ParamGizmos.tsx', [["fxLevel(useStore.getState().tracks, fx.track)", "fxLevel(useStore.getState().tracks, trackIndex(useStore.getState().tracks, 'fx', fx.trackId))"], ["x.track === c.trackId", "x.trackId === c.trackId"]]);
edit('Preview.tsx', [["track: ctx.videoTracks.length, start:", "trackId: 'trial-text', start:"], ["track: 0 }", "trackId: 'trial-fx' }"], ["track: ctx.tracks.fx.length, start:", "trackId: 'trial-fx', start:"], ["s.activeTrack.idx", "trackIndex(s.tracks, s.activeTrack.kind, s.activeTrack.id)"], ["tracks.video[c.trackId]?.hidden", "tracks.video.find((t) => t.id === c.trackId)?.hidden"], ["track: anim.track, start:", "trackId: anim.trackId, start:"]]);
edit('dnd.ts', [["s.tracks.video[clip.trackId]?.locked", "s.tracks.video.find((t) => t.id === clip.trackId)?.locked"], ["c.trackId === idx", "c.trackId === s.tracks.video[idx]?.id"], ["fxUnder.trackId === idx", "fxUnder.trackId === s.tracks.fx[idx]?.id"]]);
edit('SubtitlesDialog.tsx', [["x.track === c.trackId", "x.trackId === c.trackId"], ["s.tracks.video[c.trackId]?.locked", "s.tracks.video.find((t) => t.id === c.trackId)?.locked"], ["s.tracks.video[c.trackId]?.noCaptions", "s.tracks.video.find((t) => t.id === c.trackId)?.noCaptions"], ["const n = new Map<number, number>()", "const n = new Map<string, number>()"], ["tracks.video[i]", "tracks.video.find((t) => t.id === i)"], ["a[0] - b[0]", "trackIndex(tracks, 'video', a[0]) - trackIndex(tracks, 'video', b[0])"], ["setTrackCaptions(i, !on)", "setTrackCaptions(trackIndex(tracks, 'video', i), !on)"], ["{$t('影片')} {i + 1}", "{tracks.video.find((t) => t.id === i)?.name || $t('影片 {0}', trackIndex(tracks, 'video', i) + 1)}"]]);
