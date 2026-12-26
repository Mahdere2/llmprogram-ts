# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `run` accepts `--no-cache` and provider flags, and logs progress to stderr (#12).

### Changed

- **Breaking:** the `template` field now defaults to Nunjucks (Jinja-style syntax), matching the Python llmprogram examples. Add `template_engine: handlebars` to a program to keep Handlebars (#27).
- Inline templates are compiled once per program (#27).

### Fixed

- `llmprogram-web` rejects invalid `--port` values and unknown options, and has `--help` (#43).
- Handlebars templates no longer HTML-escape values in prompts (#9).

## [0.1.0] - 2025-08-26

### Added

- First release: LLM programs defined in YAML, with JSON-schema validated inputs and outputs, Handlebars prompt templates, Redis caching, SQLite execution logging, streaming and batch processing.
- CLI for running programs and generating fine-tuning datasets from the log.
- Web service that exposes programs as REST endpoints, with DuckDB analytics.

[Unreleased]: https://github.com/goodput-dev/llmprogram-ts/commits/main
[0.1.0]: https://www.npmjs.com/package/llmprogram/v/0.1.0
