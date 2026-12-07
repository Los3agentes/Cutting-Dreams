# Cutting-Dreams: offline DSP bridge (experimental)

## Decision and scope

Keep CuttingFloor as the sole project, timeline, score, routing and job engine. Do not fork its data model or duplicate its mixer. On baseline 118f2a35b3f7a9360c02d943448b9f0d01db4e06, tools/music/src/main.cpp uses Tracktion Engine and JUCE for offline routing; tools/music/CMakeLists.txt sets JUCE_PLUGINHOST_VST3=0 (also LV2 and LADSPA disabled). The Dockerfile pins the native dependencies and builds Linux amd64/arm64. DawDreamer documents VST effects and Faust processing on macOS, Windows and Linux. Its GPL-3.0 and the fork's AGPL-3.0 notices must be preserved. Plugin and dependency licences need independent review.

This first vertical slice is a **local, opt-in, offline audio effect bridge**, not a replacement engine or a new MCP server. It processes an existing WAV using one trusted local Faust program or native VST effect and emits a new stereo 24-bit PCM WAV for existing media.import. Keep source audio and the editable score. No production configuration, package manifests, Docker images, score schemas or existing MCP tool signatures are changed. No automatic download, plugin discovery, external service, or GUI. No claims of sample-accurate plugin latency compensation or plugin state preservation.

## Workflow

1. Render the original score (or selected part) using score.render in WAV format, or export a timeline as WAV. Save the result in a local folder.
2. On the machine where the user chooses to install DawDreamer, use a separate Python 3.11–3.14 environment compatible with the chosen release and plugin architecture. Install dawdreamer, numpy, scipy there only after approval. Do not alter the production container or existing audio environments. Record exact package versions after validation; no unverified dependency lock is supplied.
3. Save a local file half.dsp containing:

    process = _,_ : *(0.5),*(0.5);

4. Run:

    python tools/dreamer-bridge/render.py source.wav result.wav --faust half.dsp

   For a trusted stereo effect installed on this machine:

    python tools/dreamer-bridge/render.py source.wav result.wav --plugin /path/to/effect.vst3

   The plugin uses its default state for this experiment. The supplied source is not overwritten. The script rejects nonfinite or over-full-scale output and emits frame count and sample peak. Peak is not true peak. The result is trimmed to the source length; tails are not included.
5. Place the new WAV in the configured read-only input mount (CUTTINGFLOOR_MEDIA on the host), then use existing media.import with path /media/videos/result.wav. Wait for job.get, then use score.add_region for an audio region or clip.add for a timeline. Preserve the unprocessed track/version. Analyze loudness and true peak on the imported result and compare duration, content and onset alignment before use.

## Verification gate

Run from tools/dreamer-bridge:

    python -m unittest -v test_render.py

The mock tests verify adapter logic, not the native engine. The real Faust test is required before merging. Test actual plugin compatibility on the target architecture using a licensed plugin, plus a complete score.render → bridge → media.import → score/timeline render round trip. Compare input/output sample counts, level, offset, source hashes, and test failures/no overwrite. Run upstream pnpm check and the native Docker test target as applicable. No merge until the applicable tests pass.

## Security and rollback

Only trusted local DSP source and plugin binaries; native plugins and Faust code are not sandboxed by this script. Never expose this CLI directly to public requests or untrusted MCP arguments. Offline worker isolation and resource limits are prerequisites for any future hosted integration. No automatic plugin execution from a project file. Never commit private audio, keys, plugin binaries, licence keys, or personal paths. Revert the experimental commits or stop invoking the bridge; no production data migration.

## Next gate

If the first round trip works, decide whether a native Tracktion/JUCE device extension or a separate optional host worker is the smaller durable solution for external plugins. Do not add a second project store, a generic graph API, a new UI, or a Faust compiler service before this evidence exists. Independent GUIs should consume CuttingFloor's existing HTTP API (POST /v1/<tool>, OpenAPI), with authentication appropriate to deployment, rather than embed another engine.

Sources inspected: baseline README.md, package.json, compose.yaml, Dockerfile, tools/music/CMakeLists.txt, tools/music/src/main.cpp; DawDreamer README (https://github.com/DBraun/DawDreamer). No code copied from DawDreamer; calls its public Python API. No production deployment performed.
