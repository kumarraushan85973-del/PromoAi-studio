# PromoAI Studio - storage

Runtime file storage. **Contents are never committed** (see `.gitignore`).

```
storage/
├── uploads/   user-supplied documents (PDF, DOCX, MD, TXT, ZIP) - Phase 2
├── audio/     narration WAV files produced by Piper - Phase 4
├── models/    Piper voice models (.onnx) - not committed, download separately
├── renders/   generated video output (MP4) - Phase 5
└── tmp/       scratch space: probe files, screenshots, intermediate frames
```

Configure the root with the `STORAGE_ROOT` environment variable. The service reports the
storage directory as unavailable on `/health/full` if it is missing or not writable.

## Voice models (Phase 4)

Narration needs a Piper voice in `storage/models/piper`. Models are never downloaded
automatically — fetch one explicitly:

```powershell
py -3.12 -m pip install piper-tts
py -3.12 -m piper.download_voices en_US-lessac-medium --download-dir storage/models/piper
```

Then set `TTS_MODEL_DIR` in `backend/.env` (paths there are relative to the backend
workspace, so `../storage/models/piper`). `/api/v1/system/capabilities` reports
`voiceGeneration` as unavailable with the exact missing piece until this is done.
