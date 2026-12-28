# mount/

Drop your own data here. The DATA deck lists this folder through the web server
(python3 -m http.server, or the Docker stack, which mounts it read-only) and watches it for changes.
Sub-folders become sources: everything in mount/social/ is offered as one feed, mount/docs/ as another.

Formats parsed in the browser, no libraries: PDF (text layer, scanned detection), DOCX, XLSX, PPTX,
MP4/MOV (codecs, size, fps, variable frame rate), MP3, WAV, PNG/JPEG/GIF (EXIF GPS), Parquet (schema
and row count), Avro (schema), CSV/TSV (any delimiter, Windows-1252), JSON, NDJSON, X archive
tweets.js, Reddit listings, email (.eml), WebVTT/SRT subtitles, RSS, HTML, Markdown, text.

The samples here mirror real exports: X API v2 filtered stream, Reddit listing JSON, YouTube Data API v3
videos.list, Stripe webhook events (one retried duplicate), a Debezium-style Avro change stream, a Zendesk
incremental export, a Salesforce report as XLSX, a vendor CSV in Windows-1252, a contract PDF, a scanned
invoice PDF (no text layer), a WebVTT transcript, a podcast RSS feed and a WAV tone. The two video files
are header-only (valid MP4/MOV boxes, no media data) so the repository stays small; the HEVC one has a
variable frame rate. Replace them with real clips and the same parser reads them.

Files you add are ignored by git (see .gitignore) except these samples.
