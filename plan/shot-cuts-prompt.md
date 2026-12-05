# Task: TransNetV2 shot-cut detection → auto-edit + timeline split

Repo: E:\edit (YBeat). Read `CLAUDE.md` first and follow it (short UI labels, `src/ui/Toggle.tsx` components, i18n en/ja sync, reuse existing styles, no hacks). Do NOT commit, stash, reset or revert — the tree has the user's uncommitted work (other files like `src/ui/aeboard/*` are being edited in parallel; don't touch them). Read `plan/shot-cuts.md` (the design; don't edit it). Don't edit or delete this prompt file either. Don't touch the tutorial (`helpText.ts` TUTORIAL) — that's done after the plan is finished.

## Model facts (verified)
- Already registered in `src/engine/models.ts` as id `transnetv2` (use `ensureModel` / `ModelDeclined` like `src/engine/beatAnalysis.ts` does; look at how beat/face/track workers create onnxruntime-web sessions and copy that pattern).
- Input `input`: float32 [1, 100, 27, 48, 3], RGB 0–255 (48 wide × 27 high, HWC). Outputs: two [1, 100, 1] tensors, ALREADY sigmoided; use the first (single-frame cut probability).
- Frames at 25 fps. Windowing (official): pad start with 25 copies of the first frame, pad end with copies of the last frame so the total is a multiple of 50 plus 50 (pad_end = 25 + 50 - (n % 50 || 50)); slide a 100-frame window with stride 50; keep outputs [25:75] of each window; trim to n. Cut = frame with prob > 0.5; a run of consecutive frames above 0.5 (dissolve) → one cut at the frame with the max prob. Cut time = (frame index + 1) / 25 (boundary after that frame) — keep it consistent with how `MediaInfo.cuts` are used in `windowScore` (±0.1s margin).
- Speed: ~1 s per window native single-thread; expect slower in WASM → must run in a worker, report progress.

## Decisions from the user
1. Auto-edit: a setting switch, **default OFF**. Add an optional boolean to `AutoEditSettings` (`src/engine/autoEditSettings.ts`), e.g. `shotCuts?: boolean`, and a `Switch` row in the auto-edit settings UI near similar media-analysis options (find where `kenBurns` or similar boolean settings are shown). Label short, e.g. 「切鏡點偵測」.
   - When ON: during media analysis (`sampleAll` in `src/engine/mediaSampler.ts`, called from `src/engine/autoEditApply.ts:~947`), for video media also run TransNetV2 and use its cuts as `MediaInfo.cuts` instead of the heuristic from `analyzeSamples`. Include it in the progress reporting.
   - When OFF, or model declined / failed: keep current heuristic cuts. Never block auto-edit on the model.
   - Cache the model result per media in the existing analysis cache (`src/engine/analysisStore.ts`), keyed so heuristic vs model results don't mix (and invalidated by `modelGeneration('transnetv2')` if that's how other caches do it). If you add a new IndexedDB db name, put it in the model's `caches` in `models.ts` so deleting the model clears it.
2. Timeline: right-click menu item on video clips 「依切鏡點分割」: run detection (same function/cache, model download prompt via `ensureModel`) on the clip's media, then split the clip at every cut inside its [in, in+duration·rate] source range, as ONE undo step, using the store's existing split logic (so keys/fx/timing/audio follow as normal split does). Respect speed/remap mapping from source time → timeline time the way existing split-at-time code does. Show progress/busy using whatever existing pattern long operations use (e.g. how auto subtitles / beat detection show progress). If no cuts found, a short status message.

## Decoding
- Decode every frame at 25 fps scaled to 48×27 RGB. Reuse the decoding infrastructure in `mediaSampler.ts` (`sampleDecoded` WebCodecs path / fallbacks) instead of writing a second decoder; refactor shared pieces rather than duplicating. Stream windows to inference so memory stays bounded for long videos (don't hold all frames of a 1-hour video).
- Cancelable via the existing stop/cancel signals.

## Tests / verification
- Pure logic tests in a new `tests/shotCuts.test.ts`: windowing/padding indexes, merging consecutive above-threshold frames into one cut, cut → timeline split positions with rate.
- Run `npx tsc --noEmit -p .` and the full `npm test` once at the end (this touches shared code: settings, mediaSampler, store split). Fix failures caused by your change. Errors in `src/ui/aeboard/*` come from other in-progress work — ignore them.
- Don't open a browser to test; list what the user should click instead.
- Append to `todo.md` 「待手動確認」: items needing real-browser checks (model download prompt, progress, auto-edit with switch on avoids cross-cut picks, right-click split result, speed on a long video).

Final message: short summary — files changed, decisions you made, anything left undone.
